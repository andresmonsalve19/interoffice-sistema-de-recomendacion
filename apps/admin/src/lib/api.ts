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
  /** Cuerpo JSON. */
  cuerpo?: unknown;
  /** Cuerpo binario tal cual (un Excel), con su tipo; no va con `cuerpo`. */
  archivo?: { datos: Blob; tipo: string };
  /** `archivo`: la respuesta es un archivo para descargar (`ArchivoDescargado`), no JSON. */
  formato?: 'json' | 'archivo';
  /** Tope de espera; por defecto `ESPERA_MAXIMA_MS`. Una subida grande necesita más. */
  esperaMs?: number;
  /** Token CSRF de la sesión; la API lo exige en todo cambio con sesión. */
  csrf?: string | null;
  senal?: AbortSignal;
}

/** Un archivo que la API devolvió para descargar, con el nombre de `Content-Disposition`. */
export interface ArchivoDescargado {
  datos: Blob;
  nombre: string | null;
}

/**
 * El nombre de `Content-Disposition: attachment; filename="…"`. Solo se acepta un Excel con un
 * nombre simple (sin rutas ni comillas, sin empezar por punto): lo pone la API, pero el navegador
 * lo usará como nombre del archivo. Si no cumple, quien llama usa su propio nombre.
 */
export function nombreDeAdjunto(cabecera: string | null): string | null {
  const nombre = /filename="([^"]+)"/.exec(cabecera ?? '')?.[1];
  return nombre && /^\w[\w.-]{0,114}\.xlsx$/.test(nombre) ? nombre : null;
}

/**
 * Une el prefijo sin permitir rutas que se salgan de `/admin-api/`. El navegador normaliza
 * `%2e%2e` como `..` y `\` como `/`: se rechazan antes, y el resultado se comprueba además con
 * el mismo parser de URL que usa `fetch`. Un valor variable (un id) va siempre con `segmento()`.
 */
export function rutaApi(ruta: string): string {
  const limpia = ruta.replace(/^\/+/, '');
  const camino = limpia.split(/[?#]/, 1)[0] ?? '';
  const invalida =
    camino.length === 0 ||
    /\\|%2e|%5c/i.test(camino) ||
    camino.split('/').some((parte) => parte === '.' || parte === '..') ||
    !new URL(`/admin-api/${limpia}`, 'http://panel.invalid').pathname.startsWith('/admin-api/');
  if (invalida) throw new Error(`Ruta de la API inválida: ${ruta}`);
  return `/admin-api/${limpia}`;
}

/**
 * Un valor variable (un id, un código del Excel) como **un** segmento de la ruta:
 * `pedir(\`productos/${segmento(id)}\`)`. `encodeURIComponent` no codifica los puntos, así que
 * `.` y `..` se rechazan aparte.
 */
export function segmento(valor: string | number): string {
  const texto = String(valor);
  if (texto === '' || texto === '.' || texto === '..') {
    throw new Error(`Segmento de ruta inválido: «${texto}»`);
  }
  return encodeURIComponent(texto);
}

/** Si la API no responde en este tiempo, se corta: «Saliendo…» no puede quedar para siempre. */
export const ESPERA_MAXIMA_MS = 30_000;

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
  if (respuesta.status === 408) {
    // El servidor dejó de esperar el cuerpo (una subida lenta): no recibió nada.
    return new ErrorPanel(
      408,
      'tiempo_agotado',
      'El envío tardó demasiado y el servidor no lo recibió. Pruebe con una conexión más rápida.',
    );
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
  if (opciones.archivo) cabeceras['Content-Type'] = opciones.archivo.tipo;
  if (opciones.csrf) cabeceras['X-CSRF-Token'] = opciones.csrf;

  const hayCuerpo = opciones.cuerpo !== undefined || opciones.archivo !== undefined;
  const metodo = opciones.metodo ?? (hayCuerpo ? 'POST' : 'GET');
  const limite = AbortSignal.timeout(opciones.esperaMs ?? ESPERA_MAXIMA_MS);
  const senal =
    opciones.senal && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([opciones.senal, limite])
      : (opciones.senal ?? limite);

  /** Sin respuesta: la persona cancelló (se relanza) o se cortó por tiempo o red. */
  const sinRespuesta = (error: unknown): unknown => {
    if (opciones.senal?.aborted) return error;
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      return new ErrorPanel(
        0,
        SIN_CONEXION,
        metodo === 'GET'
          ? 'El servidor no respondió a tiempo. Intente de nuevo.'
          : 'El servidor no respondió a tiempo. Revise si el cambio quedó hecho antes de repetirlo.',
      );
    }
    return new ErrorPanel(0, SIN_CONEXION, MENSAJE_SIN_CONEXION);
  };

  let respuesta: Response;
  try {
    respuesta = await fetch(rutaApi(ruta), {
      method: metodo,
      headers: cabeceras,
      credentials: 'same-origin',
      cache: 'no-store',
      signal: senal,
      ...(opciones.archivo
        ? { body: opciones.archivo.datos }
        : opciones.cuerpo === undefined
          ? {}
          : { body: JSON.stringify(opciones.cuerpo) }),
    });
  } catch (error) {
    throw sinRespuesta(error);
  }

  if (!respuesta.ok) throw await errorDeRespuesta(respuesta);
  if (respuesta.status === 204) return undefined as T;
  try {
    if (opciones.formato === 'archivo') {
      const archivo: ArchivoDescargado = {
        datos: await respuesta.blob(),
        nombre: nombreDeAdjunto(respuesta.headers.get('content-disposition')),
      };
      return archivo as T;
    }
    return (await respuesta.json()) as T;
  } catch (error) {
    if (senal.aborted) throw sinRespuesta(error);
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

/** La API ya no reconoce la sesión (venció, se cerró o quedó a mitad del segundo paso). */
export function sesionPerdida(error: unknown): boolean {
  return (
    error instanceof ErrorPanel &&
    (error.codigo === 'no_autenticado' || error.codigo === 'segundo_factor_pendiente')
  );
}

/** Lo que `pedirConSesion` necesita de la sesión del panel (`lib/sesion.tsx`). */
export interface SesionPedido {
  /** Token CSRF vigente; se lee en cada intento, porque la sesión rota. */
  csrf: () => string | null;
  /** Vuelve a pedir el token (`GET auth/sesion`): otra pestaña pudo rotar la sesión. */
  refrescar: () => Promise<void>;
  /** Abre el diálogo de reautenticación; `true` si la persona confirmó. */
  reautenticar: (accion?: string) => Promise<boolean>;
  /** La API respondió con éxito: la sesión renovó su inactividad. */
  alResponder: () => void;
}

export interface OpcionesSesion extends Omit<OpcionesPedido, 'csrf'> {
  /** Qué se va a hacer, para el diálogo de reautenticación («Para cambiar la contraseña…»). */
  accion?: string;
}

/**
 * Pide a la API con la sesión del panel:
 * - Con `csrf_invalido`, otra pestaña rotó la sesión (la cookie ya es la nueva y el token de
 *   esta pestaña no): pide el token otra vez y repite **una** vez.
 * - Con `no_autenticado`, si el token cambió mientras la petición viajaba (esta pestaña rotó la
 *   sesión y la petición salió con la cookie anterior), repite una vez.
 * - Con `reautenticacion_requerida`, abre el diálogo y repite una vez (`conReautenticacion`).
 *
 * Repetir es seguro: en los tres casos la API rechazó la petición antes de hacer nada.
 */
export async function pedirConSesion<T>(
  ruta: string,
  opciones: OpcionesSesion,
  sesion: SesionPedido,
): Promise<T> {
  const { accion, ...resto } = opciones;
  const enviar = async (token: string | null): Promise<T> => {
    const respuesta = await pedirApi<T>(ruta, { ...resto, csrf: token });
    sesion.alResponder();
    return respuesta;
  };
  const intentar = async (): Promise<T> => {
    const token = sesion.csrf();
    try {
      return await enviar(token);
    } catch (error) {
      if (esError(error, 'csrf_invalido')) {
        await sesion.refrescar();
        if (sesion.csrf() !== token) return enviar(sesion.csrf());
      } else if (sesionPerdida(error) && sesion.csrf() !== token) {
        return enviar(sesion.csrf());
      }
      throw error;
    }
  };
  return conReautenticacion(intentar, () => sesion.reautenticar(accion));
}
