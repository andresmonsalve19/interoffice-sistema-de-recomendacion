import { DESFASE_COLOMBIA_MS } from '@interoffice/shared';

/** La hora de Colombia: el desfase fijo es el de `@interoffice/shared`, que usa también el worker. */
export { DESFASE_COLOMBIA_MS };
export const ZONA_HORARIA = 'America/Bogota';

/** El día en Colombia de un instante, `AAAA-MM-DD`. */
export function diaEnColombia(instante: Date): string {
  return new Date(instante.getTime() - DESFASE_COLOMBIA_MS).toISOString().slice(0, 10);
}
