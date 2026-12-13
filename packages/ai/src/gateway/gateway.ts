import {
  generateText,
  type Experimental_DownloadFunction as DownloadFunction,
  type ModelMessage,
} from 'ai';
import {
  crearModeloDeProveedor,
  type AgenteIA,
  type FabricaDeModelos,
  type ProveedorIA,
} from '../proveedores.js';
import { ErrorDeIA } from './errores.js';
import {
  crearModeloConRespaldo,
  type AvisoDeFallo,
  type ModeloConRespaldo,
  type ModeloElegido,
  type Respondio,
  type UsoDeLlamada,
  type UsoSinMedir,
} from './modelo-con-respaldo.js';

/** La configuración de un agente como la guarda el panel (`AgentConfig` y su prompt activo). */
export interface ConfiguracionAgente {
  principal: ModeloElegido;
  respaldo: ModeloElegido | null;
  /** De 0 a 2; el gateway la recorta al máximo de cada proveedor. */
  temperatura: number;
  maxTokens: number;
  /** El prompt ACTIVO del agente, o `null` si no tiene. */
  prompt: { id: string; contenido: string } | null;
}

/**
 * Lo que el gateway necesita del servidor. Se consulta en cada `preparar`: un cambio de
 * proveedor, modelo o prompt en el panel vale desde la siguiente llamada, sin desplegar.
 */
/**
 * Para qué se pide la configuración: `PRUEBA` es la prueba del panel (un mensaje fijo de a lo
 * sumo `TOKENS_PRUEBA`), que el tope de presupuesto no detiene ni degrada (tarea 5.5).
 */
export type MotivoLlamada = 'AGENTE' | 'PRUEBA';

export interface PuertosGateway {
  configuracion(agente: AgenteIA, motivo: MotivoLlamada): Promise<ConfiguracionAgente | null>;
  /** La clave en claro del proveedor, o `null`. Nunca se registra ni se devuelve. */
  clave(proveedor: ProveedorIA): Promise<string | null>;
  registrarUso(uso: UsoDeLlamada): Promise<void>;
  /** Un intento fallido, sin la conversación ni la clave: para el log del servidor. */
  alFallar?(aviso: AvisoDeFallo): void;
  alFallarRegistro?(error: unknown, uso: UsoDeLlamada): void;
  /** Una respuesta que no se pudo medir (flujo cortado, sin `finish` o sin tokens). */
  alUsoSinMedir?(aviso: UsoSinMedir): void;
  /** Solo para pruebas: reemplaza a los proveedores reales. */
  fabrica?: FabricaDeModelos;
  reintentos?: number;
  esperaBaseMs?: number;
  tiempoPorIntentoMs?: number;
}

/**
 * Ningún archivo se descarga por URL desde el servidor: el SDK descargaría cualquier URL que
 * llegue en un mensaje, también nombres internos de la red de Docker (SSRF, docs/03 §23).
 */
const sinDescargas: DownloadFunction = (archivos) =>
  archivos.length === 0
    ? Promise.resolve([])
    : Promise.reject(new ErrorDeIA('PROVEEDOR', 'No se aceptan archivos por URL.'));

/**
 * Ajustes del SDK que van en toda llamada de un agente. La telemetría va apagada: una
 * integración global (un APM, por ejemplo) recibiría el prompt y la conversación del cliente
 * (docs/03 §4).
 */
export interface AjustesAgente {
  temperature: number;
  maxOutputTokens: number;
  /** En 0: los reintentos los hace el gateway, por modelo, antes de pasar al respaldo. */
  maxRetries: 0;
  telemetry: { isEnabled: false };
  experimental_download: DownloadFunction;
}

/** Lo que se pasa al SDK (`generateText`, `streamText`) para que hable un agente. */
export interface AgentePreparado {
  agente: AgenteIA;
  modelo: ModeloConRespaldo;
  /** El prompt activo del agente, como instrucciones del sistema. */
  system: string;
  promptVersionId: string;
  principal: ModeloElegido;
  respaldo: ModeloElegido | null;
  /** Se pasan tal cual al SDK (`...ajustes`). */
  ajustes: AjustesAgente;
}

export interface ContextoLlamada {
  /** La conversación a la que se carga el gasto (`UsageEvent.conversationId`). */
  conversacionId?: string | null;
}

interface OpcionesDeTiempo {
  senal?: AbortSignal;
  /** Tiempo máximo de toda la llamada, con reintentos y respaldo. Por defecto, 60 s. */
  tiempoMaximoMs?: number;
}

export interface OpcionesProbar extends OpcionesDeTiempo {
  /**
   * Plazo de cada intento, si es menor que el del gateway: para que el respaldo alcance a
   * contestar dentro de un tiempo total corto.
   */
  tiempoPorIntentoMs?: number;
  /**
   * Prueba este modelo en lugar del principal del agente, sin respaldo: el modelo económico del
   * tope de gasto (tarea 5.5), con la temperatura del agente.
   */
  modelo?: ModeloElegido | undefined;
}

export interface OpcionesGenerarTexto extends ContextoLlamada, OpcionesDeTiempo {
  mensajes: ModelMessage[];
}

export interface TextoGenerado {
  texto: string;
  respondio: Respondio;
  tokensEntrada: number;
  tokensSalida: number;
  /** La versión del prompt con que se llamó (`generarTexto`; la prueba no usa el prompt). */
  promptVersionId?: string;
}

export interface GatewayIA {
  preparar(agente: AgenteIA, contexto?: ContextoLlamada): Promise<AgentePreparado>;
  generarTexto(agente: AgenteIA, opciones: OpcionesGenerarTexto): Promise<TextoGenerado>;
  /**
   * Prueba que el proveedor, el modelo y la clave del agente responden: un mensaje fijo, sin
   * el prompt del agente ni datos de nadie, y una respuesta de a lo sumo `TOKENS_PRUEBA`.
   */
  probar(agente: AgenteIA, opciones?: OpcionesProbar): Promise<TextoGenerado>;
}

/** El único mensaje que se manda sin el prompt del agente. */
export const MENSAJE_PRUEBA = 'Responda solo con la palabra: listo';
/** Tope de la prueba: basta con saber que el proveedor contesta. */
export const TOKENS_PRUEBA = 32;

const NADA = () => undefined;

/**
 * Gateway de IA multiproveedor (tarea 5.1, ADR-016). El proveedor, el modelo, el respaldo, la
 * temperatura, el tope de tokens y el prompt de cada agente salen del panel en cada llamada;
 * nada de eso está fijo en el código (docs/04 §1).
 */
export function crearGateway(puertos: PuertosGateway): GatewayIA {
  async function leerConfiguracion(
    agente: AgenteIA,
    motivo: MotivoLlamada = 'AGENTE',
  ): Promise<ConfiguracionAgente> {
    const config = await puertos.configuracion(agente, motivo);
    if (!config) {
      throw new ErrorDeIA('SIN_CONFIGURACION', `El agente ${agente} no tiene modelo configurado.`);
    }
    return config;
  }

  function armarModelo(
    agente: AgenteIA,
    config: ConfiguracionAgente,
    contexto: ContextoLlamada,
    plazoPedidoMs?: number,
  ): ModeloConRespaldo {
    const plazos = [puertos.tiempoPorIntentoMs, plazoPedidoMs].filter(
      (ms): ms is number => ms !== undefined,
    );
    return crearModeloConRespaldo({
      agente,
      principal: config.principal,
      respaldo: config.respaldo,
      conversacionId: contexto.conversacionId ?? null,
      obtenerClave: (proveedor) => puertos.clave(proveedor),
      fabrica: puertos.fabrica ?? crearModeloDeProveedor,
      registrarUso: (uso) => puertos.registrarUso(uso),
      alFallar: puertos.alFallar?.bind(puertos) ?? NADA,
      alFallarRegistro: puertos.alFallarRegistro?.bind(puertos) ?? NADA,
      alUsoSinMedir: puertos.alUsoSinMedir?.bind(puertos) ?? NADA,
      ...(puertos.reintentos === undefined ? {} : { reintentos: puertos.reintentos }),
      ...(puertos.esperaBaseMs === undefined ? {} : { esperaBaseMs: puertos.esperaBaseMs }),
      ...(plazos.length === 0 ? {} : { tiempoPorIntentoMs: Math.min(...plazos) }),
    });
  }

  function ajustesDe(config: ConfiguracionAgente, maxTokens = config.maxTokens): AjustesAgente {
    return {
      temperature: config.temperatura,
      maxOutputTokens: Math.min(maxTokens, config.maxTokens),
      maxRetries: 0,
      telemetry: { isEnabled: false },
      experimental_download: sinDescargas,
    };
  }

  async function preparar(
    agente: AgenteIA,
    contexto: ContextoLlamada = {},
  ): Promise<AgentePreparado> {
    const config = await leerConfiguracion(agente);
    if (!config.prompt) {
      throw new ErrorDeIA('SIN_PROMPT', `El agente ${agente} no tiene un prompt activo.`);
    }
    return {
      agente,
      modelo: armarModelo(agente, config, contexto),
      system: config.prompt.contenido,
      promptVersionId: config.prompt.id,
      principal: config.principal,
      respaldo: config.respaldo,
      ajustes: ajustesDe(config),
    };
  }

  /** Llama al modelo con un tiempo máximo para todo (reintentos y respaldo incluidos). */
  async function ejecutar(
    modelo: ModeloConRespaldo,
    system: string | undefined,
    mensajes: ModelMessage[],
    ajustes: AjustesAgente,
    opciones: OpcionesDeTiempo,
  ): Promise<TextoGenerado> {
    const tiempo = AbortSignal.timeout(opciones.tiempoMaximoMs ?? 60_000);
    const senal = opciones.senal ? AbortSignal.any([opciones.senal, tiempo]) : tiempo;
    // Se acabó el tiempo de toda la llamada y no la canceló quien llamó.
    const sinTiempo = () => tiempo.aborted && !opciones.senal?.aborted;
    try {
      const resultado = await generateText({
        model: modelo,
        ...(system === undefined ? {} : { system }),
        messages: mensajes,
        ...ajustes,
        abortSignal: senal,
      });
      const respondio = modelo.respondio;
      if (!respondio) throw new ErrorDeIA('PROVEEDOR', 'La IA no respondió. Intente de nuevo.');
      return {
        texto: resultado.text,
        respondio,
        tokensEntrada: resultado.usage.inputTokens ?? 0,
        tokensSalida: resultado.usage.outputTokens ?? 0,
      };
    } catch (error) {
      if (sinTiempo()) {
        const intentos = ErrorDeIA.esInstancia(error) ? error.intentos : [];
        throw new ErrorDeIA('TIEMPO', 'La IA tardó demasiado en responder.', intentos);
      }
      if (ErrorDeIA.esInstancia(error)) throw error;
      if (senal.aborted) throw new ErrorDeIA('CANCELADA', 'Se canceló la llamada a la IA.');
      // Un error del SDK fuera del modelo (p. ej., mensajes mal formados): sin su contenido.
      throw new ErrorDeIA('PROVEEDOR', 'La IA no respondió. Intente de nuevo.');
    }
  }

  async function generarTexto(
    agente: AgenteIA,
    opciones: OpcionesGenerarTexto,
  ): Promise<TextoGenerado> {
    const preparado = await preparar(agente, opciones);
    const generado = await ejecutar(
      preparado.modelo,
      preparado.system,
      opciones.mensajes,
      preparado.ajustes,
      opciones,
    );
    return { ...generado, promptVersionId: preparado.promptVersionId };
  }

  async function probar(agente: AgenteIA, opciones: OpcionesProbar = {}): Promise<TextoGenerado> {
    const leida = await leerConfiguracion(agente, 'PRUEBA');
    const config = opciones.modelo
      ? { ...leida, principal: opciones.modelo, respaldo: null }
      : leida;
    return ejecutar(
      armarModelo(agente, config, {}, opciones.tiempoPorIntentoMs),
      undefined,
      [{ role: 'user', content: MENSAJE_PRUEBA }],
      ajustesDe(config, TOKENS_PRUEBA),
      opciones,
    );
  }

  return { preparar, generarTexto, probar };
}
