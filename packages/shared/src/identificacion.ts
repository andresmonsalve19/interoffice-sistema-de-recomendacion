/**
 * Identificación del cliente (tarea 3.6, ADR-010; docs/03 §2 y §15). Lo comparten la API y la
 * web.
 */

/**
 * Largo mínimo de la contraseña del cliente (context/12 B88, ADR-036). Provisional: ASVS 5.0.0
 * L2 pide 8 como mínimo; NIST SP 800-63B recomienda 15 cuando la contraseña es el único factor.
 * Además no puede estar filtrada ni ser fácil de adivinar con los datos del cliente.
 */
export const MIN_CONTRASENA_CLIENTE = 8;

/** Largo máximo: el mismo del admin. Más largo solo alargaría el hash. */
export const MAX_CONTRASENA_CLIENTE = 256;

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

/**
 * Minutos que sirve el enlace para cambiar la contraseña olvidada (ADR-038, context/12 B92).
 * Provisional. La web lo dice al pedirlo y el correo también.
 */
export const VIGENCIA_ENLACE_RECUPERACION_MIN = 30;

/**
 * Ruta de la web que abre el enlace del correo. El token va después de `#`: el navegador no lo
 * manda al servidor, no queda en los registros de Caddy ni sale en el `Referer` (ADR-038).
 */
export const RUTA_RESTABLECER = '/restablecer';

/** Respuesta de identificar, entrar, crear la contraseña o registrarse. */
export type EstadoIdentificacion =
  /** Hay sesión con la lista del cliente. */
  | { estado: 'ACCESO' }
  /** El cliente ya tiene contraseña: la web la pide. */
  | { estado: 'CONTRASENA' }
  /**
   * El cliente está registrado pero aún no tiene contraseña (o el admin la borró): la crea ahí
   * mismo. `correo`: el registrado, enmascarado; allí llega el aviso de que se creó.
   */
  | { estado: 'CREAR_CONTRASENA'; correo: string }
  /** El documento no está registrado: la web muestra el registro. */
  | { estado: 'NO_REGISTRADO' };

/** Lo que la web sabe de su sesión (`GET /api/cliente/sesion`). */
export type SesionCliente =
  | { estado: 'SIN_SESION' }
  /**
   * `huella`: cambia si cambia la sesión (otra identificación en otra pestaña). La web la compara
   * para no dejar a la vista precios de otra lista; no sirve para nada más.
   * `etiqueta`: la misma en todas las sesiones del cliente. La web recupera el borrador guardado
   * al terminar la sesión solo para la misma etiqueta (docs/03 §32).
   */
  | { estado: 'ACCESO'; nombre: string; huella: string; etiqueta: string };

/**
 * Sin uso por este tiempo, la sesión del cliente se cierra (context/12 B91, decidido por el
 * usuario el 2026-12-16): en un equipo compartido, quien llega después no ve las conversaciones
 * del anterior. La vigencia absoluta sigue siendo de 12 horas (B32).
 */
export const INACTIVIDAD_SESION_CLIENTE_MS = 30 * 60_000;

/**
 * La API anota el uso de la sesión a lo sumo una vez en este tiempo, para no escribir en la BD
 * en cada pedido. Por eso la sesión puede cerrarse hasta este tiempo antes de lo que calcula la
 * web desde su último pedido: la web avisa y cierra con ese margen.
 */
export const ANOTAR_USO_SESION_MS = 60_000;
