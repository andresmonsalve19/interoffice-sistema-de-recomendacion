import { modelMessageSchema, type ModelMessage } from 'ai';
import { z } from 'zod';
import { sinNotaDelGuardian } from '../guardarrailes/salida.js';

/**
 * Rearma, desde la base, lo que el modelo ve de una conversación (tarea 5.3, ADR-018). Se guarda
 * cada turno del cliente (`USUARIO`) y cada respuesta del asesor (`ASISTENTE`) con los mensajes
 * de respuesta del SDK (llamadas y resultados de herramientas). Para no crecer sin tope:
 *
 * - entran solo los últimos `TURNOS_HISTORIAL` turnos del cliente;
 * - las herramientas entran solo en las últimas `TURNOS_CON_HERRAMIENTAS` respuestas; en las
 *   anteriores queda el texto;
 * - los mensajes guardados que no pasan el esquema del SDK, o con una llamada sin su resultado
 *   (una respuesta cortada), se reemplazan por el texto.
 */

export const TURNOS_HISTORIAL = 12;
export const TURNOS_CON_HERRAMIENTAS = 3;
/** Tope del JSON de herramientas de una respuesta; si lo pasa, entra solo el texto. */
export const LARGO_MAXIMO_HERRAMIENTAS = 60_000;

export type RolGuardado = 'USUARIO' | 'ASISTENTE' | 'HERRAMIENTA' | 'SISTEMA';

export interface MensajeGuardado {
  rol: RolGuardado;
  contenido: string;
  /** En `ASISTENTE`: `{ mensajes: ResponseMessage[], ... }` (`Message.toolCalls`). */
  toolCalls: unknown;
}

const mensajesDeRespuesta = z.array(modelMessageSchema);

/** Los mensajes de herramientas de una respuesta, si están completos y bien formados. */
function mensajesValidos(toolCalls: unknown): ModelMessage[] | null {
  if (typeof toolCalls !== 'object' || toolCalls === null) return null;
  const crudos = (toolCalls as { mensajes?: unknown }).mensajes;
  if (!Array.isArray(crudos) || crudos.length === 0) return null;
  if (JSON.stringify(crudos).length > LARGO_MAXIMO_HERRAMIENTAS) return null;
  const leidos = mensajesDeRespuesta.safeParse(crudos);
  if (!leidos.success) return null;
  const mensajes = leidos.data;
  // Solo respuestas del modelo y resultados de herramientas: nada que se haga pasar por el
  // sistema o por el cliente.
  if (mensajes.some((m) => m.role !== 'assistant' && m.role !== 'tool')) return null;

  const llamadas = new Set<string>();
  const resultados = new Set<string>();
  for (const mensaje of mensajes) {
    if (typeof mensaje.content === 'string') continue;
    for (const parte of mensaje.content) {
      if (parte.type === 'tool-call') llamadas.add(parte.toolCallId);
      if (parte.type === 'tool-result') resultados.add(parte.toolCallId);
    }
  }
  for (const id of llamadas) if (!resultados.has(id)) return null;
  return mensajes;
}

export interface OpcionesHistorial {
  turnos?: number;
  turnosConHerramientas?: number;
}

/**
 * Los mensajes para el modelo, en orden. `guardados` va del más antiguo al más reciente. Los
 * roles `HERRAMIENTA` y `SISTEMA` no se guardan como filas propias y se ignoran.
 */
export function rearmarHistorial(
  guardados: readonly MensajeGuardado[],
  opciones: OpcionesHistorial = {},
): ModelMessage[] {
  const turnos = opciones.turnos ?? TURNOS_HISTORIAL;
  const conHerramientas = opciones.turnosConHerramientas ?? TURNOS_CON_HERRAMIENTAS;

  const relevantes = guardados.filter((m) => m.rol === 'USUARIO' || m.rol === 'ASISTENTE');
  // Desde el turno del cliente número `turnos` contando desde el final.
  let desde = 0;
  let vistos = 0;
  for (let i = relevantes.length - 1; i >= 0; i--) {
    if (relevantes[i]!.rol !== 'USUARIO') continue;
    vistos++;
    if (vistos === turnos) {
      desde = i;
      break;
    }
  }
  const ventana = relevantes.slice(desde);

  let respuestasRestantes = ventana.filter((m) => m.rol === 'ASISTENTE').length;
  const salida: ModelMessage[] = [];
  for (const mensaje of ventana) {
    if (mensaje.rol === 'USUARIO') {
      salida.push({ role: 'user', content: mensaje.contenido });
      continue;
    }
    const reciente = respuestasRestantes <= conHerramientas;
    respuestasRestantes--;
    const completos = reciente ? mensajesValidos(mensaje.toolCalls) : null;
    if (completos) {
      salida.push(...completos);
    } else {
      // La nota del guardián es para el cliente: no vuelve al modelo (ADR-019).
      const texto = sinNotaDelGuardian(mensaje.contenido);
      if (texto.trim() !== '') salida.push({ role: 'assistant', content: texto });
    }
  }
  return salida;
}
