import { ErrorPanel, esError, mensajeDe, REAUTENTICACION_CANCELADA } from './api';

/**
 * Errores de la API por campo (`detalles` de un 400), para ponerlos junto a cada campo. Si un
 * campo trae varios, queda el primero.
 */
export function erroresPorCampo(error: unknown): Record<string, string> {
  const errores: Record<string, string> = {};
  if (!(error instanceof ErrorPanel)) return errores;
  for (const { campo, mensaje } of error.detalles) {
    const clave = campo.split('.')[0] ?? '';
    if (clave && !(clave in errores)) errores[clave] = mensaje;
  }
  return errores;
}

/** Mensaje general de un error; la reautenticación cancelada es informativa, no una falla. */
export function resultadoDeError(error: unknown): { texto: string; tono: 'error' | 'info' } {
  if (esError(error, REAUTENTICACION_CANCELADA)) return { texto: error.message, tono: 'info' };
  return { texto: mensajeDe(error), tono: 'error' };
}
