import type { EstadoIdentificacion, SesionCliente } from '@interoffice/shared';
import { ErrorApi, pedirApi, SIN_CONEXION } from './api';

/** Lo que la web sabe de su sesión: `GET /api/cliente/sesion` (docs/03 §15 y §16). */
export function leerSesion(senal?: AbortSignal): Promise<SesionCliente> {
  return pedirApi<SesionCliente>('sesion', senal ? { senal } : {});
}

export type { EstadoIdentificacion, SesionCliente };

/**
 * ¿La API no respondió (sin red, sin respuesta a tiempo o el proxy sin la API)? Solo entonces
 * se usa la salida de respaldo: ante un rechazo (un 403 por el origen, por ejemplo) borrar la
 * cookie aquí haría creer que se salió mientras la sesión sigue viva en el servidor.
 */
function apiSinResponder(error: unknown): boolean {
  return error instanceof ErrorApi && (error.estado === 0 || error.codigo === SIN_CONEXION);
}

/**
 * Cierra la sesión (docs/03 §28): `POST salir` en la API. Si ya no había sesión, también es
 * salir. Si la API no responde, la salida de respaldo de la web (`/salir`) borra la cookie en
 * este navegador; la sesión del servidor vence sola. Devuelve `false` si no se pudo salir.
 */
export async function salir(): Promise<boolean> {
  try {
    await pedirApi('salir', { metodo: 'POST' });
    return true;
  } catch (error) {
    if (error instanceof ErrorApi && error.codigo === 'sin_sesion') return true;
    if (!apiSinResponder(error)) return false;
  }
  try {
    const respuesta = await fetch('/salir', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    return respuesta.ok;
  } catch {
    return false;
  }
}
