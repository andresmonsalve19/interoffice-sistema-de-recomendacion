/**
 * Cliente HTTP del panel. Toda llamada va a `/admin-api` en el **mismo origen** del panel
 * (rewrites de Next en desarrollo, Caddy en producción; docs/03 §12): así el navegador manda
 * la cookie `__Host-` y la cabecera `Origin` que la API exige. El token CSRF nunca se guarda en
 * el navegador: vive en memoria y llega en el cuerpo del login, del segundo paso, de la
 * reautenticación y de `GET auth/sesion`.
 */

export type Metodo = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface DetalleError {
  campo: string;
  mensaje: string;
}

/** Error de la API con su código estable y el mensaje en español que ella misma escribe. */
export class ErrorPanel extends Error {
  constructor(
    /** Estado HTTP; 0 si no hubo respuesta. */
    readonly estado: number,
    readonly codigo: string,
    mensaje: string,
    readonly detalles: readonly DetalleError[] = [],
  ) {
    super(mensaje);
    this.name = 'ErrorPanel';
  }
}

export const SIN_CONEXION = 'sin_conexion';
export const MENSAJE_SIN_CONEXION =
  'No hay conexión con el servidor. Revise su red e intente de nuevo.';
const MENSAJE_DESCONOCIDO = 'Ocurrió un error inesperado. Intente de nuevo.';

export interface OpcionesPedido {
  metodo?: Metodo;
  cuerpo?: unknown;
  /** Token CSRF de la sesión; la API lo exige en todo cambio con sesión. */
  csrf?: string | null;
  senal?: AbortSignal;
}

/** Une el prefijo sin permitir rutas que se salgan de `/admin-api/`. */
export function rutaApi(ruta: string): string {
  const limpia = ruta.replace(/^\/+/, '');
  if (limpia.length === 0 || limpia.split(/[/?#]/).some((parte) => parte === '..')) {
    throw new Error(`Ruta de la API inválida: ${ruta}`);
  }
  return `/admin-api/${limpia}`;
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

/** Convierte una respuesta con error en `ErrorPanel`, aunque el cuerpo no sea JSON. */
export async function errorDeRespuesta(respuesta: Response): Promise<ErrorPanel> {
  let cuerpo: unknown = null;
  try {
    cuerpo = await respuesta.json();
  } catch {
    // Un proxy o el servidor caído pueden responder HTML: se usa el mensaje genérico.
  }
  if (esCuerpoError(cuerpo)) {
    return new ErrorPanel(
      respuesta.status,
      cuerpo.error,
      cuerpo.mensaje,
      detallesDe(cuerpo.detalles),
    );
  }
  if (respuesta.status === 502 || respuesta.status === 503 || respuesta.status === 504) {
    return new ErrorPanel(respuesta.status, SIN_CONEXION, MENSAJE_SIN_CONEXION);
  }
  return new ErrorPanel(respuesta.status, 'error_desconocido', MENSAJE_DESCONOCIDO);
}

/**
 * Pide a la API y devuelve el JSON de la respuesta (`undefined` si es 204). Ante un error
 * lanza `ErrorPanel`; sin red, con el código `sin_conexion`.
 */
export async function pedirApi<T>(ruta: string, opciones: OpcionesPedido = {}): Promise<T> {
  const cabeceras: Record<string, string> = { Accept: 'application/json' };
  if (opciones.cuerpo !== undefined) cabeceras['Content-Type'] = 'application/json';
  if (opciones.csrf) cabeceras['X-CSRF-Token'] = opciones.csrf;

  let respuesta: Response;
  try {
    respuesta = await fetch(rutaApi(ruta), {
      method: opciones.metodo ?? (opciones.cuerpo === undefined ? 'GET' : 'POST'),
      headers: cabeceras,
      credentials: 'same-origin',
      cache: 'no-store',
      ...(opciones.cuerpo === undefined ? {} : { body: JSON.stringify(opciones.cuerpo) }),
      ...(opciones.senal ? { signal: opciones.senal } : {}),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ErrorPanel(0, SIN_CONEXION, MENSAJE_SIN_CONEXION);
  }

  if (!respuesta.ok) throw await errorDeRespuesta(respuesta);
  if (respuesta.status === 204) return undefined as T;
  try {
    return (await respuesta.json()) as T;
  } catch {
    throw new ErrorPanel(respuesta.status, 'error_desconocido', MENSAJE_DESCONOCIDO);
  }
}

/** Mensaje para mostrar de cualquier error (los que no son de la API, genéricos). */
export function mensajeDe(error: unknown): string {
  return error instanceof ErrorPanel ? error.message : MENSAJE_DESCONOCIDO;
}

/** ¿Es el error de la API con este código? */
export function esError(error: unknown, codigo: string): error is ErrorPanel {
  return error instanceof ErrorPanel && error.codigo === codigo;
}

export const REAUTENTICACION_CANCELADA = 'reautenticacion_cancelada';

/**
 * Hace la acción y, si la API pide reautenticación (403 `reautenticacion_requerida`), espera a
 * que la persona se reautentique y la repite **una** vez. La acción debe leer el token CSRF en
 * cada llamada: la reautenticación rota la sesión y trae otro (docs/03 §12).
 */
export async function conReautenticacion<T>(
  accion: () => Promise<T>,
  reautenticar: () => Promise<boolean>,
): Promise<T> {
  try {
    return await accion();
  } catch (error) {
    if (!esError(error, 'reautenticacion_requerida')) throw error;
    if (!(await reautenticar())) {
      throw new ErrorPanel(
        0,
        REAUTENTICACION_CANCELADA,
        'No se hizo el cambio: falta confirmar su identidad.',
      );
    }
    return accion();
  }
}
