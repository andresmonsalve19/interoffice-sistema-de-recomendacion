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
  | { estado: 'ACCESO'; nombre: string | null };
