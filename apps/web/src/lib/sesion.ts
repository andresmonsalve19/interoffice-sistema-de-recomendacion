import type { EstadoIdentificacion, SesionCliente } from '@interoffice/shared';
import { pedirApi } from './api';

/** Lo que la web sabe de su sesión: `GET /api/cliente/sesion` (docs/03 §15 y §16). */
export function leerSesion(senal?: AbortSignal): Promise<SesionCliente> {
  return pedirApi<SesionCliente>('sesion', senal ? { senal } : {});
}

export type { EstadoIdentificacion, SesionCliente };

/**
 * Cierra la sesión: `POST salir` en la API y, si la API no responde, la salida de respaldo de la
 * web (`/salir`), que borra la cookie en este navegador. Devuelve `false` si ninguna funcionó.
 */
export async function salir(): Promise<boolean> {
  try {
    await pedirApi('salir', { metodo: 'POST' });
    return true;
  } catch {
    // Sin red, con la API caída o con un rechazo: la cookie se borra igual en este navegador.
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
