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
import {
  crearRevisor,
  detectarPromesas,
  huellasSinContacto,
  notaDelGuardian,
  revisarPartes,
  revisarSalida,
  SEPARADOR_PARTES,
  type HallazgoSalida,
} from '../guardarrailes/salida.js';
import { cerrarConTexto, LIMITES_TURNO, limitarLlamadas } from './limites.js';
import { CONTACTO_COMERCIAL } from './prompts-iniciales.js';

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
  /** Lo que ve el cliente: revisado por el guardián, con su nota si la hubo (ADR-019). */
  texto: string;
  /** Lo que el guardián tuvo que corregir o advertir; vacío si nada. */
  hallazgos: HallazgoSalida[];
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
  /**
   * Otros prompts que el texto tampoco puede repetir: los de los subagentes, cuya respuesta
   * lee el asesor (ADR-019).
   */
  promptsProtegidos?: readonly string[];
  /**
   * Ejemplos de la memoria de casos (tarea 7.5, ADR-029): van después del prompt, en las
   * instrucciones del sistema, pero no entran en las huellas del guardián. No son secretos, y el
   * asesor puede responder parecido sin que eso sea una fuga.
   */
  ejemplos?: string;
  /** Para registrar el fallo del proveedor (sin el error: puede traer la conversación). */
  alFallar?: (error: unknown) => void;
  /** El contacto de comercial que rige, para la nota del guardián (Configuración, ADR-042). */
  contacto?: string;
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
  const huellas = huellasSinContacto(
    [agente.system, ...(opciones.promptsProtegidos ?? [])],
    [CONTACTO_COMERCIAL, opciones.contacto ?? ''],
  );
  const { herramientas, contador } = limitarLlamadas(
    opciones.herramientas,
    LIMITES_TURNO.llamadasAsesor,
  );
  // El AI SDK resuelve `steps` si al menos un paso terminó, aunque el siguiente falle.
  let fallo: { error: unknown } | undefined;
  const resultado = streamText({
    model: agente.modelo,
    // El prompt va primero y sin cambios: los ejemplos al final no rompen la caché del prefijo.
    system: opciones.ejemplos ? `${agente.system}\n\n${opciones.ejemplos}` : agente.system,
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
  const fin = Promise.all([resultado.steps, resultado.responseMessages, resultado.totalUsage]).then(
    ([hechos, mensajes, uso]): TurnoTerminado => {
      // Un corte a mitad del flujo puede cerrar sin error: sin pasos terminados no hay turno.
      if (opciones.abortSignal.aborted) throw opciones.abortSignal.reason;
      if (fallo) throw fallo.error;
      if (hechos.at(-1)?.finishReason === 'tool-calls') throw new TurnoIncompleto();
      // El texto de todos los pasos, no solo el del último (`resultado.text`): es lo que vio el
      // cliente, y lo que se guarda y se evalúa.
      const partes = hechos.flatMap((paso) =>
        paso.content.flatMap((parte) => (parte.type === 'text' ? [parte.text] : [])),
      );
      const revisado = revisarPartes(partes, { huellas });
      const nota = revisado.hallazgos.includes('FUGA')
        ? null
        : notaDelGuardian(revisado.hallazgos, opciones.contacto);
      return {
        texto: revisado.texto + (nota ?? ''),
        hallazgos: revisado.hallazgos,
        // El historial que vuelve al modelo tampoco lleva lo que el guardián quitó.
        mensajes: mensajes.map((mensaje) => revisarMensaje(mensaje, huellas)),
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
    },
  );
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
        }).pipeThrough(paraElCliente(huellas, opciones.contacto)),
      }),
  };
}

const MENSAJE_ERROR_HERRAMIENTA = 'La herramienta no respondió.';

/** Lo que el navegador ve de la entrada de una herramienta: sin el texto libre del modelo. */
function entradaVisible(herramienta: string | undefined, entrada: unknown): unknown {
  if (typeof entrada !== 'object' || entrada === null) return {};
  const objeto = entrada as Record<string, unknown>;
  // Lista blanca: solo campos cerrados (enums, números, ids). El texto libre del modelo (la
  // búsqueda, la categoría, la referencia, la pregunta a un subagente) no pasa por el guardián.
  if (herramienta === 'armar_cotizacion') {
    const items = Array.isArray(objeto['items']) ? (objeto['items'] as unknown[]) : [];
    return {
      items: items.map((item) =>
        typeof item === 'object' && item !== null
          ? elegir(item as Record<string, unknown>, CAMPOS_ITEM)
          : {},
      ),
    };
  }
  const campos = herramienta === undefined ? undefined : CAMPOS_VISIBLES[herramienta];
  return campos === undefined ? {} : elegir(objeto, campos);
}

/** Los campos de entrada que ve el navegador, por herramienta; las demás no muestran nada. */
const CAMPOS_VISIBLES: Readonly<Record<string, readonly string[]>> = {
  buscar_productos: ['tipo', 'soloDisponibles', 'limite'],
  obtener_producto: ['id'],
  precio_para_cliente: ['ids'],
  disponibilidad: ['ids'],
  compatibilidad_partes: ['productoId', 'parteId'],
  politicas: ['tema', 'subtema'],
  agregar_a_cotizacion: ['productoId', 'paqueteId', 'cantidad'],
};

/** De cada item de `armar_cotizacion`: el producto o paquete y la cantidad, sin la referencia. */
const CAMPOS_ITEM = ['productoId', 'paqueteId', 'cantidad'] as const;

function elegir(
  objeto: Record<string, unknown>,
  claves: readonly string[],
): Record<string, unknown> {
  const elegido: Record<string, unknown> = {};
  for (const clave of claves) if (clave in objeto) elegido[clave] = objeto[clave];
  return elegido;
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

/** Un mensaje del asesor con su texto revisado (sin la nota: esa es para el cliente). */
function revisarMensaje(mensaje: ModelMessage, huellas: ReadonlySet<string>): ModelMessage {
  if (mensaje.role !== 'assistant') return mensaje;
  if (typeof mensaje.content === 'string') {
    return { ...mensaje, content: revisarSalida(mensaje.content, { huellas }).texto };
  }
  return {
    ...mensaje,
    content: mensaje.content.map((parte) =>
      parte.type === 'text'
        ? { ...parte, text: revisarSalida(parte.text, { huellas }).texto }
        : parte,
    ),
  };
}

/**
 * Filtra el flujo de UI antes de que salga al navegador: las partes de herramientas (sin lo que
 * escribe libre el modelo ni los mensajes de error) y el texto, que pasa por el guardián (un
 * revisor por parte de texto). Si hubo promesas, la nota del guardián va en una parte de texto
 * propia antes del fin.
 */
function paraElCliente(
  huellas: ReadonlySet<string>,
  contacto?: string,
): TransformStream<UIMessageChunk, UIMessageChunk> {
  const nombres = new Map<string, string>();
  const revisores = new Map<string, ReturnType<typeof crearRevisor>>();
  /** Lo que vio el cliente: cada parte de texto, en orden (como `fin`, para las promesas). */
  const vistas: string[] = [];
  let actualVista = '';
  let cortado = false;
  const revisor = (id: string) => {
    let actual = revisores.get(id);
    if (!actual) {
      actual = crearRevisor({ huellas });
      revisores.set(id, actual);
    }
    return actual;
  };
  return new TransformStream({
    transform(parte, control) {
      // Tras una fuga, nada más del turno: ni texto ni herramientas.
      if (cortado && parte.type.startsWith('tool-')) return;
      switch (parte.type) {
        case 'text-start':
          // Un id que se repite en otro paso empieza con un revisor nuevo.
          revisores.set(parte.id, crearRevisor({ huellas }));
          control.enqueue(parte);
          return;
        case 'text-delta': {
          if (cortado) return;
          const actual = revisor(parte.id);
          const salida = actual.agregar(parte.delta);
          cortado = actual.cortado;
          actualVista += salida;
          if (salida) control.enqueue({ ...parte, delta: salida });
          return;
        }
        case 'text-end': {
          const actual = revisor(parte.id);
          revisores.delete(parte.id);
          const salida = cortado && !actual.cortado ? '' : actual.cerrar();
          cortado ||= actual.cortado;
          actualVista += salida;
          if (actualVista) vistas.push(actualVista);
          actualVista = '';
          if (salida) control.enqueue({ type: 'text-delta', id: parte.id, delta: salida });
          control.enqueue(parte);
          return;
        }
        case 'finish': {
          const nota = cortado
            ? null
            : notaDelGuardian(detectarPromesas(vistas.join(SEPARADOR_PARTES)), contacto);
          if (nota) {
            const id = 'guardian';
            control.enqueue({ type: 'text-start', id });
            control.enqueue({ type: 'text-delta', id, delta: nota });
            control.enqueue({ type: 'text-end', id });
          }
          control.enqueue(parte);
          return;
        }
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
