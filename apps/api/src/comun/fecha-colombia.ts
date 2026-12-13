/**
 * La hora de Colombia. Bogotá está en UTC−5 todo el año (no hay horario de verano desde 1993):
 * el desfase fijo evita depender de la zona del servidor, que en Docker es UTC.
 */
export const DESFASE_COLOMBIA_MS = 5 * 60 * 60_000;
export const ZONA_HORARIA = 'America/Bogota';

/** El día en Colombia de un instante, `AAAA-MM-DD`. */
export function diaEnColombia(instante: Date): string {
  return new Date(instante.getTime() - DESFASE_COLOMBIA_MS).toISOString().slice(0, 10);
}
