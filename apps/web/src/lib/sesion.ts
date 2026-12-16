import type { EstadoIdentificacion, SesionCliente } from '@interoffice/shared';
import { ErrorApi, pedirApi, SIN_CONEXION } from './api';

/** Lo que la web sabe de su sesión: `GET /api/cliente/sesion` (docs/03 §15 y §16). */
export function leerSesion(senal?: AbortSignal): Promise<SesionCliente> {
  return pedirApi<SesionCliente>('sesion', senal ? { senal } : {});
}

export type { EstadoIdentificacion, SesionCliente };

/** Canal entre pestañas: al salir o identificarse en una, las demás vuelven al inicio. */
export const CANAL_SESION = 'interoffice-sesion';

/** El mensaje del canal cuando se sale a propósito: las otras pestañas no guardan lo escrito. */
export const MENSAJE_SALIDA = 'salida';

/**
 * Avisa a las otras pestañas que la sesión cambió (otra identificación o salida): la cookie es
 * una sola y lo que muestran (precios de una lista) puede ya no ser de la sesión.
 */
export function avisarCambioSesion(motivo: 'cambio' | typeof MENSAJE_SALIDA = 'cambio'): void {
  if (typeof BroadcastChannel !== 'function') return;
  const canal = new BroadcastChannel(CANAL_SESION);
  canal.postMessage(motivo);
  canal.close();
}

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
  const hecho = await salirSinAviso();
  if (hecho) avisarCambioSesion(MENSAJE_SALIDA);
  return hecho;
}

/**
 * Cierra la sesión por inactividad sin avisar a las otras pestañas: ellas ven el mismo tiempo sin
 * uso y vuelven al inicio guardando cada una lo que se escribía (con el aviso de `salir` lo
 * borrarían). Hace falta cerrarla en el servidor: el inicio, con la sesión viva, volvería al
 * asesor.
 */
export function cerrarPorInactividad(): Promise<boolean> {
  // Aquí la salida de respaldo va aunque la API rechace el cierre (un 429 o un 500): la sesión ya
  // no se usa y el servidor la da por cerrada a los 30 minutos. Sin la cookie, el inicio no vuelve
  // al asesor ni la revive con su lectura.
  return salirSinAviso(true);
}

async function salirSinAviso(respaldoSiempre = false): Promise<boolean> {
  try {
    await pedirApi('salir', { metodo: 'POST' });
    return true;
  } catch (error) {
    if (error instanceof ErrorApi && error.codigo === 'sin_sesion') return true;
    if (!respaldoSiempre && !apiSinResponder(error)) return false;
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
