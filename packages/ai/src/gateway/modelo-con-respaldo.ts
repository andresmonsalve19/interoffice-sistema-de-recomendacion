import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4GenerateResult,
  LanguageModelV4StreamPart,
  LanguageModelV4StreamResult,
  LanguageModelV4Usage,
} from '@ai-sdk/provider';
import {
  esModeloValido,
  TEMPERATURA_MAXIMA,
  type AgenteIA,
  type FabricaDeModelos,
  type ProveedorIA,
} from '../proveedores.js';
import {
  describirFallo,
  ErrorDeIA,
  type DescripcionDeFallo,
  type IntentoFallido,
  type MotivoDeFallo,
} from './errores.js';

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
  /** Todos los de entrada, también los de la caché. */
  tokensEntrada: number;
  tokensSalida: number;
  /** De `tokensEntrada`, los leídos de la caché del proveedor (tarea 5.5). */
  tokensCacheLectura: number;
  /** De `tokensEntrada`, los escritos en la caché. */
  tokensCacheEscritura: number;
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

/**
 * Una respuesta que se cobró (o pudo cobrarse) pero no se pudo medir, para el log:
 * - `cancelada`: quien leía el flujo lo cortó antes del final.
 * - `interrumpida`: el flujo se rompió (p. ej., se cayó la conexión).
 * - `sin_cierre`: el flujo terminó sin la parte `finish`, que es la que trae los tokens.
 * - `sin_conteo`: el proveedor no mandó los tokens; se registra con 0.
 */
export interface UsoSinMedir extends ModeloElegido {
  agente: AgenteIA;
  respaldo: boolean;
  motivo: 'cancelada' | 'interrumpida' | 'sin_cierre' | 'sin_conteo';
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
  alUsoSinMedir: (aviso: UsoSinMedir) => void;
  /** Reintentos por modelo ante errores pasajeros (429, 5xx, red). Por defecto, 2. */
  reintentos?: number;
  /** Espera antes del primer reintento; se triplica en cada uno. Por defecto, 500 ms. */
  esperaBaseMs?: number;
  /** Si el proveedor pide esperar más que esto, se pasa al respaldo. Por defecto, 10 s. */
  esperaMaximaMs?: number;
  /**
   * Plazo de un intento: hasta la respuesta completa en `doGenerate` y hasta el primer
   * contenido en `doStream`. Si se vence, se pasa al respaldo sin reintentar. Por defecto, 25 s.
   */
  tiempoPorIntentoMs?: number;
}

/** Quién respondió la última llamada del modelo. */
export interface Respondio extends ModeloElegido {
  respaldo: boolean;
}

export interface ModeloConRespaldo extends LanguageModelV4 {
  /** El modelo que respondió la última llamada, o `null` si ninguna terminó. */
  readonly respondio: Respondio | null;
}

type Candidato = ModeloElegido & { respaldo: boolean };

type MotivoAlCrear = Extract<
  MotivoDeFallo,
  'sin_clave' | 'clave_ilegible' | 'modelo_invalido' | 'otro'
>;

/** El cliente de un candidato, o por qué no se pudo crear. */
type Instancia = { modelo: LanguageModelV4 } | { motivo: MotivoAlCrear; causa?: string };

/** El plazo de un intento: se puede cerrar antes de que venza (al llegar el primer contenido). */
interface Plazo {
  senal: AbortSignal;
  vencio(): boolean;
  cerrar(): void;
}

/** Partes del flujo que llegan antes del contenido: todavía se puede pasar al respaldo. */
const PARTES_DE_ARRANQUE: ReadonlySet<LanguageModelV4StreamPart['type']> = new Set([
  'stream-start',
  'response-metadata',
  'raw',
  'text-start',
  'reasoning-start',
]);

/** Una parte `error` del flujo, convertida en excepción para clasificarla como las demás. */
class ErrorEnFlujo extends Error {
  override readonly name = 'ErrorEnFlujo';
  constructor(readonly original: unknown) {
    super('El proveedor mandó un error en el flujo.');
  }
}

const NADA = () => undefined;

/** Con los intentos que ya fallaron: si fue por el tiempo total, el panel dice qué pasó. */
function cancelada(intentos: readonly IntentoFallido[] = []): ErrorDeIA {
  return new ErrorDeIA('CANCELADA', 'Se canceló la llamada a la IA.', [...intentos]);
}

function nombreDe(error: unknown): string {
  return error instanceof Error ? error.name : 'desconocido';
}

function plazo(ms: number, senal: AbortSignal | undefined): Plazo {
  const control = new AbortController();
  let vencido = false;
  const temporizador = setTimeout(() => {
    vencido = true;
    control.abort();
  }, ms);
  return {
    senal: senal ? AbortSignal.any([senal, control.signal]) : control.signal,
    vencio: () => vencido,
    cerrar: () => clearTimeout(temporizador),
  };
}

/**
 * Espera la promesa, pero se rinde si la señal se aborta: un proveedor (o un flujo) que no
 * atiende la señal no deja colgado al gateway.
 */
function carrera<T>(promesa: PromiseLike<T>, senal: AbortSignal): Promise<T> {
  if (senal.aborted) {
    // La promesa ya está en curso: si después falla, que no quede como rechazo sin manejar.
    promesa.then(undefined, NADA);
    return Promise.reject(new Error('Llamada abortada.'));
  }
  return new Promise<T>((resolver, rechazar) => {
    const alAbortar = () => rechazar(new Error('Llamada abortada.'));
    senal.addEventListener('abort', alAbortar, { once: true });
    promesa.then(
      (valor) => {
        senal.removeEventListener('abort', alAbortar);
        resolver(valor);
      },
      (error: unknown) => {
        senal.removeEventListener('abort', alAbortar);
        rechazar(error instanceof Error ? error : new ErrorEnFlujo(error));
      },
    );
  });
}

function esperar(ms: number, senal: AbortSignal | undefined): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolver, rechazar) => {
    if (senal?.aborted) {
      rechazar(cancelada());
      return;
    }
    const temporizador = setTimeout(() => {
      senal?.removeEventListener('abort', alAbortar);
      resolver();
    }, ms);
    function alAbortar() {
      clearTimeout(temporizador);
      rechazar(cancelada());
    }
    senal?.addEventListener('abort', alAbortar, { once: true });
  });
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
 * En streaming, el respaldo entra mientras no haya llegado contenido: si el proveedor abre el
 * flujo y lo primero que manda es un error (p. ej., `overloaded_error` con estado 200) o no
 * manda nada dentro del plazo, se pasa al siguiente modelo. Una vez que empezó a llegar texto,
 * un error se entrega como parte `error` saneada, porque lo ya mostrado no se puede retirar.
 */
export function crearModeloConRespaldo(opciones: OpcionesModeloConRespaldo): ModeloConRespaldo {
  const reintentos = opciones.reintentos ?? 2;
  const esperaBaseMs = opciones.esperaBaseMs ?? 500;
  const esperaMaximaMs = opciones.esperaMaximaMs ?? 10_000;
  const tiempoPorIntentoMs = opciones.tiempoPorIntentoMs ?? 25_000;
  const candidatos: Candidato[] = [{ ...opciones.principal, respaldo: false }];
  if (opciones.respaldo && !mismoModelo(opciones.principal, opciones.respaldo)) {
    candidatos.push({ ...opciones.respaldo, respaldo: true });
  }
  // Un cliente por candidato durante la vida del modelo (un turno): la clave se descifra una vez.
  const instancias = new Map<number, Promise<Instancia>>();
  let respondio: Respondio | null = null;

  async function crearInstancia(candidato: Candidato): Promise<Instancia> {
    if (!esModeloValido(candidato.proveedor, candidato.modelo)) {
      return { motivo: 'modelo_invalido' };
    }
    let clave: string | null;
    try {
      clave = await opciones.obtenerClave(candidato.proveedor);
    } catch (error) {
      return { motivo: 'clave_ilegible', causa: nombreDe(error) };
    }
    if (!clave) return { motivo: 'sin_clave' };
    try {
      return { modelo: opciones.fabrica(candidato.proveedor, candidato.modelo, clave) };
    } catch (error) {
      return { motivo: 'otro', causa: nombreDe(error) };
    }
  }

  function instancia(indice: number): Promise<Instancia> {
    let promesa = instancias.get(indice);
    if (!promesa) {
      promesa = crearInstancia(candidatos[indice]!);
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

  function datosDe(candidato: Candidato) {
    return {
      agente: opciones.agente,
      proveedor: candidato.proveedor,
      modelo: candidato.modelo,
      respaldo: candidato.respaldo,
    };
  }

  function quienRespondio(candidato: Candidato): Respondio {
    return {
      proveedor: candidato.proveedor,
      modelo: candidato.modelo,
      respaldo: candidato.respaldo,
    };
  }

  function avisar(
    intento: IntentoFallido,
    candidato: Candidato,
    siguiente: AvisoDeFallo['siguiente'],
  ) {
    opciones.alFallar({
      ...intento,
      agente: opciones.agente,
      respaldo: candidato.respaldo,
      siguiente,
    });
  }

  function intentoDe(
    candidato: Candidato,
    fallo: DescripcionDeFallo,
    llamadas: number,
  ): IntentoFallido {
    return {
      proveedor: candidato.proveedor,
      modelo: candidato.modelo,
      motivo: fallo.motivo,
      ...(fallo.estadoHttp === undefined ? {} : { estadoHttp: fallo.estadoHttp }),
      llamadas,
    };
  }

  /** Recorre los candidatos con reintentos hasta que uno responda. */
  async function conRespaldo<R>(
    llamada: LanguageModelV4CallOptions,
    ejecutar: (
      modelo: LanguageModelV4,
      opcionesAjustadas: LanguageModelV4CallOptions & { abortSignal: AbortSignal },
      candidato: Candidato,
      intento: { llamadas: number; plazo: Plazo },
    ) => Promise<R>,
  ): Promise<R> {
    const senal = llamada.abortSignal;
    const intentos: IntentoFallido[] = [];
    for (const [indice, candidato] of candidatos.entries()) {
      const hayOtro = indice < candidatos.length - 1;
      const creada = await instancia(indice);
      if (!('modelo' in creada)) {
        const intento: IntentoFallido = {
          proveedor: candidato.proveedor,
          modelo: candidato.modelo,
          motivo: creada.motivo,
          ...(creada.causa === undefined ? {} : { causa: creada.causa }),
          llamadas: 0,
        };
        intentos.push(intento);
        avisar(intento, candidato, hayOtro ? 'respaldo' : 'rendirse');
        continue;
      }
      for (let llamadas = 1; ; llamadas++) {
        if (senal?.aborted) throw cancelada(intentos);
        const limite = plazo(tiempoPorIntentoMs, senal);
        try {
          const ajustada = { ...ajustar(candidato.proveedor, llamada), abortSignal: limite.senal };
          return await ejecutar(creada.modelo, ajustada, candidato, { llamadas, plazo: limite });
        } catch (error) {
          if (senal?.aborted) {
            // El tiempo total (o quien llamó) cortó este intento: queda como sin respuesta a tiempo.
            intentos.push(
              intentoDe(candidato, { motivo: 'tiempo', reintentable: false }, llamadas),
            );
            throw cancelada(intentos);
          }
          // Un plazo vencido no se reintenta en el mismo modelo: se pasa al respaldo.
          const fallo: DescripcionDeFallo = limite.vencio()
            ? { motivo: 'tiempo', reintentable: false }
            : describirFallo(error instanceof ErrorEnFlujo ? error.original : error);
          const espera = Math.max(fallo.esperaPedidaMs ?? 0, esperaBaseMs * 3 ** (llamadas - 1));
          const reintentar =
            fallo.reintentable && llamadas <= reintentos && espera <= esperaMaximaMs;
          const intento = intentoDe(candidato, fallo, llamadas);
          avisar(intento, candidato, reintentar ? 'reintentar' : hayOtro ? 'respaldo' : 'rendirse');
          if (!reintentar) {
            intentos.push(intento);
            break;
          }
          try {
            await esperar(espera, senal);
          } catch {
            intentos.push(intento);
            throw cancelada(intentos);
          }
        } finally {
          limite.cerrar();
        }
      }
    }
    const sinClave = (intento: IntentoFallido) =>
      intento.motivo === 'sin_clave' || intento.motivo === 'clave_ilegible';
    if (intentos.every(sinClave)) {
      throw new ErrorDeIA(
        'SIN_CLAVE',
        'Ningún modelo del agente tiene una clave activa.',
        intentos,
      );
    }
    if (intentos.every((intento) => intento.motivo === 'tiempo')) {
      throw new ErrorDeIA('TIEMPO', 'La IA tardó demasiado en responder.', intentos);
    }
    throw new ErrorDeIA('PROVEEDOR', 'La IA no respondió. Intente de nuevo.', intentos);
  }

  function usoDe(candidato: Candidato, uso: LanguageModelV4Usage): UsoDeLlamada {
    if (uso.inputTokens.total === undefined && uso.outputTokens.total === undefined) {
      opciones.alUsoSinMedir({ ...datosDe(candidato), motivo: 'sin_conteo' });
    }
    // El total de entrada debe incluir los tokens en caché (el de salida, los de razonamiento).
    // Si un proveedor da un total menor que sus partes (sin caché + caché), se toma la suma:
    // así la caché nunca pasa del total (la BD lo exige) y no se cobra de menos.
    const lecturaDada = Math.max(uso.inputTokens.cacheRead ?? 0, 0);
    const escrituraDada = Math.max(uso.inputTokens.cacheWrite ?? 0, 0);
    const entrada = Math.max(
      uso.inputTokens.total ?? 0,
      Math.max(uso.inputTokens.noCache ?? 0, 0) + lecturaDada + escrituraDada,
    );
    const lectura = Math.min(lecturaDada, entrada);
    const escritura = Math.min(escrituraDada, entrada - lectura);
    return {
      ...datosDe(candidato),
      tokensEntrada: entrada,
      tokensSalida: uso.outputTokens.total ?? 0,
      tokensCacheLectura: lectura,
      tokensCacheEscritura: escritura,
      conversacionId: opciones.conversacionId,
    };
  }

  /**
   * El resto del flujo, después del primer contenido: registra el uso con la parte `finish`,
   * sanea los errores (partes `error` y excepciones del flujo) y avisa si el uso se pierde.
   */
  function flujoMedido(
    lector: ReadableStreamDefaultReader<LanguageModelV4StreamPart>,
    iniciales: readonly LanguageModelV4StreamPart[],
    candidato: Candidato,
    llamadas: number,
  ): ReadableStream<LanguageModelV4StreamPart> {
    let medido = false;
    function perdido(motivo: UsoSinMedir['motivo']) {
      if (medido) return;
      medido = true;
      opciones.alUsoSinMedir({ ...datosDe(candidato), motivo });
    }
    function interrumpida(error: unknown): ErrorDeIA {
      const intento = intentoDe(candidato, describirFallo(error), llamadas);
      avisar(intento, candidato, 'rendirse');
      return new ErrorDeIA('PROVEEDOR', 'La respuesta de la IA se interrumpió.', [intento]);
    }
    async function entregar(
      parte: LanguageModelV4StreamPart,
      controlador: ReadableStreamDefaultController<LanguageModelV4StreamPart>,
    ) {
      if (parte.type === 'finish') {
        medido = true;
        await registrar(usoDe(candidato, parte.usage));
        controlador.enqueue(parte);
      } else if (parte.type === 'error') {
        controlador.enqueue({ type: 'error', error: interrumpida(parte.error) });
      } else {
        controlador.enqueue(parte);
      }
    }
    return new ReadableStream<LanguageModelV4StreamPart>({
      async start(controlador) {
        for (const parte of iniciales) await entregar(parte, controlador);
      },
      async pull(controlador) {
        try {
          const { done, value } = await lector.read();
          if (done) {
            perdido('sin_cierre');
            controlador.close();
            return;
          }
          await entregar(value, controlador);
        } catch (error) {
          perdido('interrumpida');
          controlador.enqueue({ type: 'error', error: interrumpida(error) });
          controlador.close();
        }
      },
      cancel(motivo) {
        perdido('cancelada');
        return lector.cancel(motivo);
      },
    });
  }

  const principal = candidatos[0]!;
  return {
    specificationVersion: 'v4',
    provider: `interoffice.${principal.proveedor.toLowerCase()}`,
    modelId: principal.modelo,
    // Ninguna URL la descarga el proveedor. El SDK descargaría el archivo desde el servidor:
    // por eso el gateway pasa además un `experimental_download` que rechaza toda URL.
    supportedUrls: {},
    get respondio() {
      return respondio;
    },

    doGenerate(llamada): Promise<LanguageModelV4GenerateResult> {
      return conRespaldo(llamada, async (modelo, ajustada, candidato) => {
        const resultado = await carrera(modelo.doGenerate(ajustada), ajustada.abortSignal);
        respondio = quienRespondio(candidato);
        await registrar(usoDe(candidato, resultado.usage));
        return resultado;
      });
    },

    doStream(llamada): Promise<LanguageModelV4StreamResult> {
      return conRespaldo(llamada, async (modelo, ajustada, candidato, intento) => {
        const senal = ajustada.abortSignal;
        const pendiente = modelo.doStream(ajustada);
        let resultado: LanguageModelV4StreamResult;
        try {
          resultado = await carrera(pendiente, senal);
        } catch (error) {
          // Si el flujo llega después del corte (un proveedor que no atiende la señal), se
          // cancela: si no, seguiría generando tokens que se cobran.
          pendiente.then((tarde) => tarde.stream.cancel().catch(NADA), NADA);
          throw error;
        }
        const lector = resultado.stream.getReader();
        const iniciales: LanguageModelV4StreamPart[] = [];
        try {
          for (;;) {
            const { done, value } = await carrera(lector.read(), senal);
            if (done) break;
            if (value.type === 'error') throw new ErrorEnFlujo(value.error);
            iniciales.push(value);
            if (!PARTES_DE_ARRANQUE.has(value.type)) break;
          }
        } catch (error) {
          lector.cancel().catch(NADA);
          throw error;
        }
        // Llegó contenido: desde aquí ya no hay respaldo ni plazo del intento.
        intento.plazo.cerrar();
        respondio = quienRespondio(candidato);
        return {
          ...resultado,
          stream: flujoMedido(lector, iniciales, candidato, intento.llamadas),
        };
      });
    },
  };
}
