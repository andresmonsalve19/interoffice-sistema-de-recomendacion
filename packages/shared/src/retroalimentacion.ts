/**
 * La calificación de una respuesta del asesor (tarea 6.4, ADR-024): 👍 o 👎 y, si el cliente
 * quiere, un comentario. Un voto por mensaje: votar otra vez lo cambia.
 */

export type ValorRetroalimentacion = 'UP' | 'DOWN';

/** Largo máximo del comentario (provisional, context/12 B64). */
export const LARGO_MAXIMO_COMENTARIO = 500;
