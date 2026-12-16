import type { TarjetaProducto } from '@interoffice/shared';
import {
  ErrorApi,
  errorDeRespuesta,
  MENSAJE_SIN_CONEXION,
  pedirApi,
  rutaApi,
  SIN_CONEXION,
} from './api';
import {
  aplicarTrozo,
  leerEventos,
  RESPUESTA_VACIA,
  type Respuesta,
  SilencioDelFlujo,
} from './flujo';
import { anotarActividad, respuestaCuentaComoUso } from './inactividad';

/** La API late cada 15 s: con tres latidos perdidos, la conexión se dio por caída. */
export const SILENCIO_MAXIMO_MS = 45_000;

export interface EnvioChat {
  conversacionId: string | null;
  mensaje: string;
  senal: AbortSignal;
  /** Cada cambio de la respuesta mientras llega. */
  alCambiar: (respuesta: Respuesta) => void;
}

/**
 * Manda un mensaje al asesor y va entregando la respuesta (`POST /api/cliente/chat`). Lanza
 * `ErrorApi` si la API lo rechaza antes de empezar (sesión, turno en curso, conversación llena,
 * límites). Si quien llama cancela, la respuesta queda `detenida` con lo que alcanzó a llegar.
 */
export async function enviarMensaje(envio: EnvioChat): Promise<Respuesta> {
  // Hasta que llegan las cabeceras no hay latidos: si la API no contesta en el mismo plazo, se
  // corta. Señal aparte, porque la de `fetch` también cortaría el cuerpo de una respuesta larga.
  const corte = new AbortController();
  const reloj = setTimeout(() => corte.abort(), SILENCIO_MAXIMO_MS);
  const detener = () => corte.abort();
  envio.senal.addEventListener('abort', detener, { once: true });
  if (envio.senal.aborted) corte.abort();
  let respuesta: Response;
  try {
    respuesta = await fetch(rutaApi('chat'), {
      method: 'POST',
      headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
      signal: corte.signal,
      body: JSON.stringify({
        ...(envio.conversacionId ? { conversacionId: envio.conversacionId } : {}),
        mensaje: envio.mensaje,
      }),
    });
  } catch {
    envio.senal.removeEventListener('abort', detener);
    if (envio.senal.aborted) return { ...RESPUESTA_VACIA, fin: 'detenida' };
    throw new ErrorApi(0, SIN_CONEXION, MENSAJE_SIN_CONEXION);
  } finally {
    clearTimeout(reloj);
  }
  if (respuestaCuentaComoUso(respuesta.status)) anotarActividad();
  if (!respuesta.ok) throw await errorDeRespuesta(respuesta);
  if (!respuesta.body) throw new ErrorApi(0, SIN_CONEXION, MENSAJE_SIN_CONEXION);

  let actual: Respuesta = { ...RESPUESTA_VACIA, partes: [] };
  try {
    for await (const trozo of leerEventos(respuesta.body, SILENCIO_MAXIMO_MS)) {
      const siguiente = aplicarTrozo(actual, trozo);
      if (siguiente !== actual) {
        actual = siguiente;
        envio.alCambiar(actual);
      }
    }
  } catch (error) {
    if (envio.senal.aborted) actual = { ...actual, fin: 'detenida' };
    else
      actual = {
        ...actual,
        fin: 'error',
        error:
          error instanceof SilencioDelFlujo
            ? 'El asesor dejó de responder. Revise su conexión e intente de nuevo.'
            : MENSAJE_SIN_CONEXION,
      };
    envio.alCambiar(actual);
    return actual;
  }
  // Sin `finish` ni error (la conexión se cerró a mitad): no se da por completa.
  if (actual.fin === 'abierta') {
    actual = envio.senal.aborted
      ? { ...actual, fin: 'detenida' }
      : { ...actual, fin: 'error', error: MENSAJE_SIN_CONEXION };
    envio.alCambiar(actual);
  }
  return actual;
}

/** Las tarjetas de los productos y paquetes, con el precio de la lista de la sesión. */
export async function pedirTarjetas(
  ids: string[],
  senal?: AbortSignal,
): Promise<TarjetaProducto[]> {
  const { tarjetas } = await pedirApi<{ tarjetas: TarjetaProducto[] }>('tarjetas', {
    cuerpo: { ids },
    ...(senal ? { senal } : {}),
  });
  return tarjetas;
}

/** La URL de una foto del catálogo (ruta de la BD, servida por la API sin sesión). */
export function urlImagen(ruta: string): string | null {
  // Las rutas vienen de la BD (`productos/…` o `catalogo/imagenes/…`); se revisan igual.
  if (!/^[a-z0-9][a-z0-9/-]*\.(png|webp|jpg)$/.test(ruta) || ruta.includes('//')) return null;
  return rutaApi(`imagenes/${ruta}`);
}
