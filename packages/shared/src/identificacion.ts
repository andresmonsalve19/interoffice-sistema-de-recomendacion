/**
 * Identificación del cliente (tarea 3.6, ADR-010; docs/03 §2 y §15). Lo comparten la API y la
 * web.
 */

/** Dígitos del código que llega al correo (context/08). */
export const DIGITOS_CODIGO = 6;

/** Vigencia del código: 10 minutos (context/08). */
export const VIGENCIA_CODIGO_MS = 10 * 60_000;

/** Intentos por código (context/08). */
export const MAX_INTENTOS_CODIGO = 5;

/**
 * Versión del texto de autorización de datos que acepta quien se registra. El texto es un
 * borrador (context/12 B5): al aprobarse, cambia la versión.
 */
export const VERSION_HABEAS_DATA = 'borrador-2026-12';

/**
 * Texto de la autorización de tratamiento de datos (Ley 1581 de 2012) de la versión
 * `VERSION_HABEAS_DATA`, tal como lo ve quien se registra. **Es un borrador** (context/12 B5).
 * Cambiarlo exige cambiar la versión: `identificacion.test.ts` fija el SHA-256 de cada una. La
 * web envía la versión que mostró y la API la compara con la suya (docs/03 §28).
 */
export const TEXTO_HABEAS_DATA =
  'Autorizo a Comercializadora Interoffice S.A.S. a tratar mis datos personales (tipo y número de documento, nombre o razón social y correo) para identificarme, mostrarme los precios que me corresponden y enviarme las cotizaciones que pida, conforme a la Ley 1581 de 2012.';

/** Respuesta de identificar, registrarse, verificar el código o pedir otro. */
export type EstadoIdentificacion =
  /** Hay sesión con la lista del cliente (o la de defecto). */
  | { estado: 'ACCESO' }
  /** Se envió un código al correo registrado, que se muestra enmascarado. */
  | { estado: 'CODIGO_ENVIADO'; correo: string }
  /** El documento no está registrado: la web muestra el registro. */
  | { estado: 'NO_REGISTRADO' };

/** Lo que la web sabe de su sesión (`GET /api/cliente/sesion`). */
export type SesionCliente =
  | { estado: 'SIN_SESION' }
  | { estado: 'CODIGO_PENDIENTE' }
  /**
   * `huella`: cambia si cambia la sesión (otra identificación en otra pestaña). La web la compara
   * para no dejar a la vista precios de otra lista; no sirve para nada más.
   * `etiqueta`: la misma en todas las sesiones del cliente (nula sin cliente registrado). La web
   * recupera el borrador guardado al terminar la sesión solo para la misma etiqueta (docs/03 §32).
   */
  | { estado: 'ACCESO'; nombre: string | null; huella: string; etiqueta: string | null };
