import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4GenerateResult,
  LanguageModelV4StreamPart,
  LanguageModelV4StreamResult,
  LanguageModelV4Usage,
} from '@ai-sdk/provider';
import {
  TEMPERATURA_MAXIMA,
  type AgenteIA,
  type FabricaDeModelos,
  type ProveedorIA,
} from '../proveedores.js';
import { describirFallo, ErrorDeIA, type IntentoFallido } from './errores.js';

/** Un proveedor y el nombre de su modelo, como los guarda `AgentConfig`. */
export interface ModeloElegido {
  proveedor: ProveedorIA;
  modelo: string;
}

/** Lo que consumió una llamada al modelo (una por paso del SDK). */
export interface UsoDeLlamada {
  agente: AgenteIA;
  proveedor: ProveedorIA;
  modelo: string;
  tokensEntrada: number;
  tokensSalida: number;
  conversacionId: string | null;
  /** Respondió el modelo de respaldo. */
  respaldo: boolean;
}

/** Un intento que falló, para el log del servidor: sin la conversación ni la clave. */
export interface AvisoDeFallo extends IntentoFallido {
  agente: AgenteIA;
  respaldo: boolean;
  /** Lo que hace el gateway después. */
  siguiente: 'reintentar' | 'respaldo' | 'rendirse';
}

export interface OpcionesModeloConRespaldo {
  agente: AgenteIA;
  principal: ModeloElegido;
  respaldo: ModeloElegido | null;
  conversacionId: string | null;
  /** La clave en claro del proveedor, o `null` si no tiene. Se pide solo si se usa. */
  obtenerClave: (proveedor: ProveedorIA) => Promise<string | null>;
  fabrica: FabricaDeModelos;
  registrarUso: (uso: UsoDeLlamada) => Promise<void>;
  alFallar: (aviso: AvisoDeFallo) => void;
  /** Si registrar el uso falla: la respuesta sigue, pero el gasto quedó sin medir. */
  alFallarRegistro: (error: unknown, uso: UsoDeLlamada) => void;
  /** Reintentos por modelo ante errores pasajeros (429, 5xx, red). Por defecto, 2. */
  reintentos?: number;
  /** Espera antes del primer reintento; se triplica en cada uno. Por defecto, 500 ms. */
  esperaBaseMs?: number;
  /** Si el proveedor pide esperar más que esto, se pasa al respaldo. Por defecto, 10 s. */
  esperaMaximaMs?: number;
}

/** Quién respondió la última llamada del modelo. */
export interface Respondio extends ModeloElegido {
  respaldo: boolean;
}

export interface ModeloConRespaldo extends LanguageModelV4 {
  /** El modelo que respondió la última llamada, o `null` si ninguna terminó. */
  readonly respondio: Respondio | null;
}

function esperar(ms: number, senal: AbortSignal | undefined): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolver, rechazar) => {
    if (senal?.aborted) {
      rechazar(new ErrorDeIA('CANCELADA', 'Se canceló la llamada a la IA.'));
      return;
    }
    const temporizador = setTimeout(() => {
      senal?.removeEventListener('abort', alAbortar);
      resolver();
    }, ms);
    function alAbortar() {
      clearTimeout(temporizador);
      rechazar(new ErrorDeIA('CANCELADA', 'Se canceló la llamada a la IA.'));
    }
    senal?.addEventListener('abort', alAbortar, { once: true });
  });
}

function tokens(uso: LanguageModelV4Usage) {
  return { tokensEntrada: uso.inputTokens.total ?? 0, tokensSalida: uso.outputTokens.total ?? 0 };
}

function mismoModelo(a: ModeloElegido, b: ModeloElegido): boolean {
  return a.proveedor === b.proveedor && a.modelo === b.modelo;
}

/**
 * Un `LanguageModelV4` que llama al modelo principal del agente y, si falla, al de respaldo
 * (tarea 5.1, ADR-016). Cada uno se reintenta ante errores pasajeros con espera creciente; los
 * reintentos del SDK deben ir en 0 (`maxRetries: 0`) para no multiplicarlos. Como cada paso del
 * SDK (también los de herramientas) pasa por aquí, el respaldo y la medición valen para todos.
 *
 * En streaming, el respaldo solo entra si el proveedor falla al abrir el flujo: una vez que
 * empezó a llegar texto, un error se entrega como parte `error` (saneada), porque lo ya
 * mostrado no se puede retirar.
 */
export function crearModeloConRespaldo(opciones: OpcionesModeloConRespaldo): ModeloConRespaldo {
  const reintentos = opciones.reintentos ?? 2;
  const esperaBaseMs = opciones.esperaBaseMs ?? 500;
  const esperaMaximaMs = opciones.esperaMaximaMs ?? 10_000;
  const candidatos: Array<ModeloElegido & { respaldo: boolean }> = [
    { ...opciones.principal, respaldo: false },
  ];
  if (opciones.respaldo && !mismoModelo(opciones.principal, opciones.respaldo)) {
    candidatos.push({ ...opciones.respaldo, respaldo: true });
  }
  // Un cliente por candidato durante la vida del modelo (un turno): la clave se descifra una vez.
  const instancias = new Map<number, Promise<LanguageModelV4 | null>>();
  let respondio: Respondio | null = null;

  function instancia(indice: number): Promise<LanguageModelV4 | null> {
    let promesa = instancias.get(indice);
    if (!promesa) {
      const candidato = candidatos[indice]!;
      promesa = opciones
        .obtenerClave(candidato.proveedor)
        .catch(() => null)
        .then((clave) =>
          clave ? opciones.fabrica(candidato.proveedor, candidato.modelo, clave) : null,
        );
      instancias.set(indice, promesa);
    }
    return promesa;
  }

  function ajustar(proveedor: ProveedorIA, llamada: LanguageModelV4CallOptions) {
    if (llamada.temperature === undefined) return llamada;
    const maxima = TEMPERATURA_MAXIMA[proveedor];
    return llamada.temperature > maxima ? { ...llamada, temperature: maxima } : llamada;
  }

  async function registrar(uso: UsoDeLlamada) {
    try {
      await opciones.registrarUso(uso);
    } catch (error) {
      opciones.alFallarRegistro(error, uso);
    }
  }

  /** Recorre los candidatos con reintentos hasta que uno responda. */
  async function conRespaldo<R>(
    llamada: LanguageModelV4CallOptions,
    ejecutar: (
      modelo: LanguageModelV4,
      opcionesAjustadas: LanguageModelV4CallOptions,
      candidato: ModeloElegido & { respaldo: boolean },
    ) => Promise<R>,
  ): Promise<R> {
    const senal = llamada.abortSignal;
    const intentos: IntentoFallido[] = [];
    for (const [indice, candidato] of candidatos.entries()) {
      const hayOtro = indice < candidatos.length - 1;
      const modelo = await instancia(indice);
      if (!modelo) {
        const intento: IntentoFallido = {
          proveedor: candidato.proveedor,
          modelo: candidato.modelo,
          motivo: 'sin_clave',
          llamadas: 0,
        };
        intentos.push(intento);
        opciones.alFallar({
          ...intento,
          agente: opciones.agente,
          respaldo: candidato.respaldo,
          siguiente: hayOtro ? 'respaldo' : 'rendirse',
        });
        continue;
      }
      for (let llamadas = 1; ; llamadas++) {
        if (senal?.aborted) throw new ErrorDeIA('CANCELADA', 'Se canceló la llamada a la IA.');
        try {
          return await ejecutar(modelo, ajustar(candidato.proveedor, llamada), candidato);
        } catch (error) {
          if (senal?.aborted) throw new ErrorDeIA('CANCELADA', 'Se canceló la llamada a la IA.');
          const fallo = describirFallo(error);
          const espera = Math.max(fallo.esperaPedidaMs ?? 0, esperaBaseMs * 3 ** (llamadas - 1));
          const reintentar =
            fallo.reintentable && llamadas <= reintentos && espera <= esperaMaximaMs;
          const intento: IntentoFallido = {
            proveedor: candidato.proveedor,
            modelo: candidato.modelo,
            motivo: fallo.motivo,
            ...(fallo.estadoHttp === undefined ? {} : { estadoHttp: fallo.estadoHttp }),
            llamadas,
          };
          opciones.alFallar({
            ...intento,
            agente: opciones.agente,
            respaldo: candidato.respaldo,
            siguiente: reintentar ? 'reintentar' : hayOtro ? 'respaldo' : 'rendirse',
          });
          if (!reintentar) {
            intentos.push(intento);
            break;
          }
          try {
            await esperar(espera, senal);
          } catch {
            throw new ErrorDeIA('CANCELADA', 'Se canceló la llamada a la IA.');
          }
        }
      }
    }
    if (intentos.every((intento) => intento.motivo === 'sin_clave')) {
      throw new ErrorDeIA(
        'SIN_CLAVE',
        'Ningún modelo del agente tiene una clave activa.',
        intentos,
      );
    }
    throw new ErrorDeIA('PROVEEDOR', 'La IA no respondió. Intente de nuevo.', intentos);
  }

  function usoDe(candidato: ModeloElegido & { respaldo: boolean }, uso: LanguageModelV4Usage) {
    return {
      agente: opciones.agente,
      proveedor: candidato.proveedor,
      modelo: candidato.modelo,
      ...tokens(uso),
      conversacionId: opciones.conversacionId,
      respaldo: candidato.respaldo,
    };
  }

  const principal = candidatos[0]!;
  return {
    specificationVersion: 'v4',
    provider: `interoffice.${principal.proveedor.toLowerCase()}`,
    modelId: principal.modelo,
    // Sin URLs propias: el gateway no manda archivos por URL a ningún proveedor.
    supportedUrls: {},
    get respondio() {
      return respondio;
    },

    doGenerate(llamada): Promise<LanguageModelV4GenerateResult> {
      return conRespaldo(llamada, async (modelo, ajustada, candidato) => {
        const resultado = await modelo.doGenerate(ajustada);
        respondio = {
          proveedor: candidato.proveedor,
          modelo: candidato.modelo,
          respaldo: candidato.respaldo,
        };
        await registrar(usoDe(candidato, resultado.usage));
        return resultado;
      });
    },

    doStream(llamada): Promise<LanguageModelV4StreamResult> {
      return conRespaldo(llamada, async (modelo, ajustada, candidato) => {
        const resultado = await modelo.doStream(ajustada);
        respondio = {
          proveedor: candidato.proveedor,
          modelo: candidato.modelo,
          respaldo: candidato.respaldo,
        };
        const medidor = new TransformStream<LanguageModelV4StreamPart, LanguageModelV4StreamPart>({
          async transform(parte, controlador) {
            if (parte.type === 'finish') {
              await registrar(usoDe(candidato, parte.usage));
              controlador.enqueue(parte);
            } else if (parte.type === 'error') {
              const fallo = describirFallo(parte.error);
              const intento: IntentoFallido = {
                proveedor: candidato.proveedor,
                modelo: candidato.modelo,
                motivo: fallo.motivo,
                ...(fallo.estadoHttp === undefined ? {} : { estadoHttp: fallo.estadoHttp }),
                llamadas: 1,
              };
              opciones.alFallar({
                ...intento,
                agente: opciones.agente,
                respaldo: candidato.respaldo,
                siguiente: 'rendirse',
              });
              controlador.enqueue({
                type: 'error',
                error: new ErrorDeIA('PROVEEDOR', 'La respuesta de la IA se interrumpió.', [
                  intento,
                ]),
              });
            } else {
              controlador.enqueue(parte);
            }
          },
        });
        return { ...resultado, stream: resultado.stream.pipeThrough(medidor) };
      });
    },
  };
}
