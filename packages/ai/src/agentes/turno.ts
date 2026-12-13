import type { ServerResponse } from 'node:http';
import {
  isStepCount,
  pipeUIMessageStreamToResponse,
  streamText,
  toUIMessageStream,
  type ModelMessage,
  type ToolSet,
  type UIMessageChunk,
} from 'ai';
import type { AgentePreparado } from '../gateway/gateway.js';
import { cerrarConTexto, LIMITES_TURNO, limitarLlamadas } from './limites.js';

/**
 * Un turno del asesor con el cliente (tarea 5.3, ADR-018): el modelo responde en flujo, con
 * sus herramientas, y al terminar entrega lo que hay que guardar. Aquí vive todo lo del AI SDK
 * para que la API no dependa de él.
 */

/** Pasos del asesor en un turno: llamadas a herramientas más la respuesta (context/12 B46). */
export const PASOS_ASESOR = 8;

/**
 * El turno terminó sin respuesta completa: el último paso pidió herramientas (se acabaron los
 * pasos) o falló el modelo después de un paso que sí terminó. Se guarda como interrumpido.
 */
export class TurnoIncompleto extends Error {
  override readonly name = 'TurnoIncompleto';
  constructor() {
    super('El turno terminó sin una respuesta completa.');
  }
}

export interface LlamadaDeHerramienta {
  herramienta: string;
  entrada: unknown;
  salida: unknown;
}

export interface TurnoTerminado {
  texto: string;
  /** Los mensajes del asesor y de sus herramientas, para rearmar el historial después. */
  mensajes: ModelMessage[];
  llamadas: LlamadaDeHerramienta[];
  tokensEntrada: number;
  tokensSalida: number;
}

export interface OpcionesTurno<H extends ToolSet> {
  agente: AgentePreparado;
  historial: ModelMessage[];
  mensaje: string;
  herramientas: H;
  abortSignal: AbortSignal;
  pasos?: number;
  /** Para registrar el fallo del proveedor (sin el error: puede traer la conversación). */
  alFallar?: (error: unknown) => void;
}

export interface OpcionesRespuesta {
  /** Va en la metadata del primer evento (por ejemplo, el id de la conversación). */
  metadataInicial?: Record<string, unknown>;
  /** Lo que ve el cliente si la respuesta falla a mitad del flujo. */
  mensajeDeFalla: string;
  keepAliveMs?: number;
}

export interface TurnoIA {
  /** Se cumple al terminar el turno; falla si se cortó o falló el modelo. */
  fin: Promise<TurnoTerminado>;
  /**
   * Escribe el turno como flujo de mensajes de UI (SSE) en la respuesta HTTP. Las cabeceras que
   * ya tenga la respuesta (`setHeader`) se conservan.
   */
  responder(salida: ServerResponse, opciones: OpcionesRespuesta): Promise<void>;
}

export function iniciarTurno<H extends ToolSet>(opciones: OpcionesTurno<H>): TurnoIA {
  const { agente } = opciones;
  const pasos = opciones.pasos ?? PASOS_ASESOR;
  const { herramientas, contador } = limitarLlamadas(
    opciones.herramientas,
    LIMITES_TURNO.llamadasAsesor,
  );
  // El AI SDK resuelve `steps` si al menos un paso terminó, aunque el siguiente falle.
  let fallo: { error: unknown } | undefined;
  const resultado = streamText({
    model: agente.modelo,
    system: agente.system,
    messages: [...opciones.historial, { role: 'user', content: opciones.mensaje }],
    tools: herramientas,
    ...agente.ajustes,
    stopWhen: isStepCount(pasos),
    prepareStep: cerrarConTexto({ pasos, tokensMaximos: LIMITES_TURNO.tokensAsesor, contador }),
    toolCallConcurrency: LIMITES_TURNO.concurrencia,
    abortSignal: opciones.abortSignal,
    onError: ({ error }) => {
      fallo ??= { error };
      opciones.alFallar?.(error);
    },
  });

  // `steps` consume el flujo aunque nadie lo lea (el evaluador no abre la respuesta HTTP).
  const fin = Promise.all([
    resultado.steps,
    resultado.text,
    resultado.responseMessages,
    resultado.totalUsage,
  ]).then(([hechos, texto, mensajes, uso]): TurnoTerminado => {
    // Un corte a mitad del flujo puede cerrar sin error: sin pasos terminados no hay turno.
    if (opciones.abortSignal.aborted) throw opciones.abortSignal.reason;
    if (fallo) throw fallo.error;
    if (hechos.at(-1)?.finishReason === 'tool-calls') throw new TurnoIncompleto();
    return {
      texto,
      mensajes,
      llamadas: hechos.flatMap((paso) =>
        paso.toolResults.map((r): LlamadaDeHerramienta => ({
          herramienta: r.toolName,
          entrada: r.input,
          salida: r.output,
        })),
      ),
      tokensEntrada: uso.inputTokens ?? 0,
      tokensSalida: uso.outputTokens ?? 0,
    };
  });
  // Quien no espere `fin` no deja un rechazo sin atender.
  fin.catch(() => undefined);

  return {
    fin,
    responder: (salida, { metadataInicial, mensajeDeFalla, keepAliveMs }) =>
      pipeUIMessageStreamToResponse({
        response: salida,
        // `no-transform`: ningún proxy lo comprime ni lo retiene.
        headers: { 'cache-control': 'no-store, no-transform' },
        ...(keepAliveMs === undefined ? {} : { keepAliveMs }),
        stream: toUIMessageStream({
          stream: resultado.stream,
          tools: herramientas,
          sendReasoning: false,
          sendSources: false,
          onError: () => mensajeDeFalla,
          messageMetadata: ({ part }) =>
            part.type === 'start' && metadataInicial ? metadataInicial : undefined,
        }).pipeThrough(paraElCliente()),
      }),
  };
}

const MENSAJE_ERROR_HERRAMIENTA = 'La herramienta no respondió.';

/** Lo que el navegador ve de la entrada de una herramienta: sin el texto libre del modelo. */
function entradaVisible(herramienta: string | undefined, entrada: unknown): unknown {
  if (typeof entrada !== 'object' || entrada === null) return {};
  if (herramienta === 'consultar_repuestos') return {};
  if (herramienta === 'armar_cotizacion') {
    const { items } = entrada as { items?: unknown };
    return items === undefined ? {} : { items };
  }
  return entrada;
}

/**
 * Lo que el navegador ve de la salida de una herramienta. De los subagentes, solo los productos
 * y el carrito: su respuesta es texto libre de otro modelo, que el asesor reescribe para el
 * cliente. De un error, solo el código: el mensaje es una instrucción para el modelo.
 */
function salidaVisible(herramienta: string | undefined, salida: unknown): unknown {
  if (typeof salida !== 'object' || salida === null) return salida;
  const objeto = salida as Record<string, unknown>;
  const error = objeto['error'] as { codigo?: unknown } | undefined;
  const soloError = error === undefined ? {} : { error: { codigo: error.codigo } };
  if (herramienta === 'consultar_repuestos' || herramienta === 'armar_cotizacion') {
    const visible: Record<string, unknown> = { ...soloError };
    for (const clave of ['productos', 'carrito'] as const) {
      if (clave in objeto) visible[clave] = objeto[clave];
    }
    return visible;
  }
  return error === undefined ? salida : soloError;
}

/** Filtra las partes de herramientas del flujo de UI antes de que salgan al navegador. */
function paraElCliente(): TransformStream<UIMessageChunk, UIMessageChunk> {
  const nombres = new Map<string, string>();
  return new TransformStream({
    transform(parte, control) {
      switch (parte.type) {
        case 'tool-input-delta':
          // El texto parcial de la entrada: con la entrada completa basta.
          return;
        case 'tool-input-start':
          nombres.set(parte.toolCallId, parte.toolName);
          control.enqueue(parte);
          return;
        case 'tool-input-available':
          nombres.set(parte.toolCallId, parte.toolName);
          control.enqueue({ ...parte, input: entradaVisible(parte.toolName, parte.input) });
          return;
        case 'tool-input-error':
          control.enqueue({ ...parte, input: {}, errorText: MENSAJE_ERROR_HERRAMIENTA });
          return;
        case 'tool-output-available':
          control.enqueue({
            ...parte,
            output: salidaVisible(nombres.get(parte.toolCallId), parte.output),
          });
          return;
        case 'tool-output-error':
          control.enqueue({ ...parte, errorText: MENSAJE_ERROR_HERRAMIENTA });
          return;
        default:
          control.enqueue(parte);
      }
    },
  });
}
