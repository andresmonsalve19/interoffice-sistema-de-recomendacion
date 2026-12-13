import type { ServerResponse } from 'node:http';
import {
  isStepCount,
  pipeUIMessageStreamToResponse,
  streamText,
  toUIMessageStream,
  type ModelMessage,
  type ToolSet,
} from 'ai';
import type { AgentePreparado } from '../gateway/gateway.js';

/**
 * Un turno del asesor con el cliente (tarea 5.3, ADR-018): el modelo responde en flujo, con
 * sus herramientas, y al terminar entrega lo que hay que guardar. Aquí vive todo lo del AI SDK
 * para que la API no dependa de él.
 */

/** Pasos del asesor en un turno: llamadas a herramientas más la respuesta (context/12 B46). */
export const PASOS_ASESOR = 8;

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
  const resultado = streamText({
    model: agente.modelo,
    system: agente.system,
    messages: [...opciones.historial, { role: 'user', content: opciones.mensaje }],
    tools: opciones.herramientas,
    ...agente.ajustes,
    stopWhen: isStepCount(opciones.pasos ?? PASOS_ASESOR),
    abortSignal: opciones.abortSignal,
    onError: ({ error }) => opciones.alFallar?.(error),
  });

  // `steps` consume el flujo aunque nadie lo lea (el evaluador no abre la respuesta HTTP).
  const fin = Promise.all([
    resultado.steps,
    resultado.text,
    resultado.responseMessages,
    resultado.totalUsage,
  ]).then(([pasos, texto, mensajes, uso]): TurnoTerminado => {
    // Un corte a mitad del flujo puede cerrar sin error: sin pasos terminados no hay turno.
    if (opciones.abortSignal.aborted) throw opciones.abortSignal.reason;
    return {
      texto,
      mensajes,
      llamadas: pasos.flatMap((paso) =>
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
          tools: opciones.herramientas,
          sendReasoning: false,
          sendSources: false,
          onError: () => mensajeDeFalla,
          messageMetadata: ({ part }) =>
            part.type === 'start' && metadataInicial ? metadataInicial : undefined,
        }),
      }),
  };
}
