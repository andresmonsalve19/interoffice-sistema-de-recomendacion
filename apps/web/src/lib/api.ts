/**
 * Cliente HTTP de la web. Toda llamada va a `/api/cliente` en el **mismo origen** de la web
 * (rewrites de Next en desarrollo, Caddy en producción; docs/03 §15): así el navegador manda la
 * cookie `__Host-interoffice-cliente` y la cabecera `Origin` que la API exige. La web no lee la
 * cookie (es `HttpOnly`) ni guarda nada de la sesión en el navegador; solo la hora del último
 * pedido, para el aviso de inactividad (`inactividad.ts`).
 */

import { anotarActividad, respuestaCuentaComoUso } from './inactividad';

/** Rutas cuya respuesta no dice que la sesión se usó. */
const SIN_USO = new Set(['salir', 'configuracion', 'visita']);

export interface DetalleError {
  campo: string;
  mensaje: string;
}

/** Error de la API con su código estable y el mensaje en español que ella misma escribe. */
export class ErrorApi extends Error {
  constructor(
    /** Estado HTTP; 0 si no hubo respuesta. */
    readonly estado: number,
    readonly codigo: string,
    mensaje: string,
    readonly detalles: readonly DetalleError[] = [],
  ) {
    super(mensaje);
    this.name = 'ErrorApi';
  }
}

export const SIN_CONEXION = 'sin_conexion';
export const MENSAJE_SIN_CONEXION =
  'No hay conexión con el servidor. Revise su red e intente de nuevo.';
export const MENSAJE_DESCONOCIDO = 'Ocurrió un error inesperado. Intente de nuevo.';
export const MENSAJE_DEMASIADOS = 'Demasiados intentos. Espere unos minutos e intente de nuevo.';

/** Si la API no responde en este tiempo, se corta: «Enviando…» no puede quedar para siempre. */
export const ESPERA_MAXIMA_MS = 30_000;

const PREFIJO = '/api/cliente/';

/**
 * Une el prefijo sin permitir rutas que se salgan de `/api/cliente/`. Las rutas son fijas (no
 * llevan valores del cliente), pero se revisan igual: el navegador normaliza `%2e%2e` como `..`
 * y `\` como `/`, y un proxy puede decodificar `%2f` como `/`. Ninguna ruta de la API lleva `%`.
 */
export function rutaApi(ruta: string): string {
  const limpia = ruta.replace(/^\/+/, '');
  const camino = limpia.split(/[?#]/, 1)[0] ?? '';
  const invalida =
    camino.length === 0 ||
    /[\\%]/.test(camino) ||
    camino.split('/').some((parte) => parte === '.' || parte === '..') ||
    !new URL(`${PREFIJO}${limpia}`, 'http://web.invalid').pathname.startsWith(PREFIJO);
  if (invalida) throw new Error(`Ruta de la API inválida: ${ruta}`);
  return `${PREFIJO}${limpia}`;
}

function esCuerpoError(
  valor: unknown,
): valor is { error: string; mensaje: string; detalles?: unknown } {
  if (typeof valor !== 'object' || valor === null) return false;
  const objeto = valor as Record<string, unknown>;
  return typeof objeto['error'] === 'string' && typeof objeto['mensaje'] === 'string';
}

function detallesDe(valor: unknown): DetalleError[] {
  if (!Array.isArray(valor)) return [];
  return valor.filter(
    (detalle): detalle is DetalleError =>
      typeof detalle === 'object' &&
      detalle !== null &&
      typeof (detalle as Record<string, unknown>)['campo'] === 'string' &&
      typeof (detalle as Record<string, unknown>)['mensaje'] === 'string',
  );
}

/** Convierte una respuesta con error en `ErrorApi`, aunque el cuerpo no sea JSON. */
export async function errorDeRespuesta(respuesta: Response): Promise<ErrorApi> {
  let cuerpo: unknown = null;
  try {
    cuerpo = await respuesta.json();
  } catch {
    // Un proxy o el servidor caído pueden responder HTML: se usa el mensaje genérico.
  }
  if (esCuerpoError(cuerpo)) {
    // La autorización de datos cambió con la página abierta (el chat, el carrito o cualquier
    // otra llamada): el asesor muestra la nueva (ADR-045).
    if (cuerpo.error === AUTORIZACION_PENDIENTE && typeof window !== 'undefined') {
      window.dispatchEvent(new Event(EVENTO_AUTORIZACION_PENDIENTE));
    }
    return new ErrorApi(
      respuesta.status,
      cuerpo.error,
      cuerpo.mensaje,
      detallesDe(cuerpo.detalles),
    );
  }
  if (respuesta.status === 502 || respuesta.status === 503 || respuesta.status === 504) {
    return new ErrorApi(respuesta.status, SIN_CONEXION, MENSAJE_SIN_CONEXION);
  }
  if (respuesta.status === 429) {
    // El límite de Cloudflare responde sin el cuerpo de la API.
    return new ErrorApi(429, 'demasiados_intentos', MENSAJE_DEMASIADOS);
  }
  return new ErrorApi(respuesta.status, 'error_desconocido', MENSAJE_DESCONOCIDO);
}

export interface OpcionesPedido {
  /** Cuerpo JSON; con él, el pedido es `POST`. */
  cuerpo?: unknown;
  /** `POST` sin cuerpo (salir, por ejemplo) o `PUT` con cuerpo (el carrito). */
  metodo?: 'GET' | 'POST' | 'PUT';
  senal?: AbortSignal;
}

/**
 * Pide a la API y devuelve el JSON de la respuesta (`undefined` si es 204). Ante un error
 * lanza `ErrorApi`; sin red o sin respuesta a tiempo, con el código `sin_conexion`. Si quien
 * llama cancela con `senal`, se relanza el error del navegador tal cual.
 */
export async function pedirApi<T>(ruta: string, opciones: OpcionesPedido = {}): Promise<T> {
  const cabeceras: Record<string, string> = { Accept: 'application/json' };
  if (opciones.cuerpo !== undefined) cabeceras['Content-Type'] = 'application/json';
  const metodo = opciones.metodo ?? (opciones.cuerpo === undefined ? 'GET' : 'POST');
  const limite = AbortSignal.timeout(ESPERA_MAXIMA_MS);
  const senal = opciones.senal ? unirSenales(opciones.senal, limite) : limite;

  const sinRespuesta = (error: unknown): unknown => {
    if (opciones.senal?.aborted) return error;
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      return new ErrorApi(0, SIN_CONEXION, 'El servidor no respondió a tiempo. Intente de nuevo.');
    }
    return new ErrorApi(0, SIN_CONEXION, MENSAJE_SIN_CONEXION);
  };

  let respuesta: Response;
  try {
    respuesta = await fetch(rutaApi(ruta), {
      method: metodo,
      headers: cabeceras,
      credentials: 'same-origin',
      cache: 'no-store',
      signal: senal,
      ...(opciones.cuerpo === undefined ? {} : { body: JSON.stringify(opciones.cuerpo) }),
    });
  } catch (error) {
    throw sinRespuesta(error);
  }
  // La API respondió: si la sesión seguía viva, contó el uso (salir no cuenta, la cierra).
  // «configuracion» es pública y no toca la sesión: no cuenta como uso (ADR-042).
  if (!SIN_USO.has(ruta) && respuestaCuentaComoUso(respuesta.status)) anotarActividad();

  if (!respuesta.ok) throw await errorDeRespuesta(respuesta);
  if (respuesta.status === 204) return undefined as T;
  try {
    return (await respuesta.json()) as T;
  } catch (error) {
    if (senal.aborted) throw sinRespuesta(error);
    throw new ErrorApi(respuesta.status, 'error_desconocido', MENSAJE_DESCONOCIDO);
  }
}

/**
 * Una señal que se cancela con cualquiera de las dos, con el motivo de la primera. Sin
 * `AbortSignal.any` (Safari < 17.4) se arma a mano: el límite de tiempo no se pierde.
 */
export function unirSenales(a: AbortSignal, b: AbortSignal): AbortSignal {
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([a, b]);
  const control = new AbortController();
  for (const senal of [a, b]) {
    if (senal.aborted) {
      control.abort(senal.reason);
      return control.signal;
    }
  }
  const cancelar = (evento: Event) => {
    control.abort((evento.target as AbortSignal).reason);
    a.removeEventListener('abort', cancelar);
    b.removeEventListener('abort', cancelar);
  };
  a.addEventListener('abort', cancelar);
  b.addEventListener('abort', cancelar);
  return control.signal;
}

/** Código del 403 de la API cuando falta aceptar la autorización de datos vigente (ADR-045). */
export const AUTORIZACION_PENDIENTE = 'autorizacion_pendiente';

/** Evento de `window` que `pedirApi` lanza con ese 403: el asesor pasa a la autorización. */
export const EVENTO_AUTORIZACION_PENDIENTE = 'interoffice:autorizacion-pendiente';

/** Mensaje para mostrar de cualquier error (los que no son de la API, genéricos). */
export function mensajeDe(error: unknown): string {
  return error instanceof ErrorApi ? error.message : MENSAJE_DESCONOCIDO;
}

/** ¿Es el error de la API con este código? */
export function esError(error: unknown, codigo: string): error is ErrorApi {
  return error instanceof ErrorApi && error.codigo === codigo;
}
