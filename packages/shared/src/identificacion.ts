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
 * Versión del texto de autorización de datos que acepta quien se registra, y que se pide aceptar
 * otra vez a quien entra con una versión anterior (context/12 B5 y B94 punto 20). Cambiar el
 * texto exige cambiar la versión: `identificacion.test.ts` fija el SHA-256 de cada una.
 */
export const VERSION_HABEAS_DATA = '2026-12-17';

/** Versiones anteriores, para la prueba del consentimiento de quien las aceptó. */
export const VERSIONES_HABEAS_DATA_ANTERIORES = ['borrador-2026-12'] as const;

/**
 * Texto de la autorización de tratamiento de datos (Ley 1581 de 2012 y Decreto 1377 de 2013,
 * hoy en el Decreto 1074 de 2015) de la versión `VERSION_HABEAS_DATA`, tal como lo ve el
 * cliente. Párrafos separados por una línea en blanco. La web envía la versión que mostró y la
 * API la compara con la suya (docs/03 §28). Redactado con los datos que dio el usuario el
 * 2026-12-17 y ajustado con las revisiones de código y seguridad (ADR-045); conviene que lo
 * revise un abogado (context/12 B5).
 */
export const TEXTO_HABEAS_DATA = [
  'Autorizo a Comercializadora Interoffice S.A.S., NIT 901.735.027-1, con domicilio en la Calle 77 #73-20 de Barranquilla, correo comercial@interoffice.com.co y teléfonos 313 529 34 49 y 314 594 89 23 (en adelante, «Interoffice»), como responsable del tratamiento, para recolectar, guardar, usar y suprimir mis datos personales de manera previa, expresa e informada, conforme a la Ley 1581 de 2012 y sus normas reglamentarias.',
  'Datos que se tratan: tipo y número de documento, nombre o razón social, correo electrónico, mi contraseña (guardada de forma que nadie la puede leer), lo que escribo al asesor virtual, las calificaciones y comentarios que dejo sobre sus respuestas, lo que busco y no encuentra, los productos que agrego o quito de mi cotización, las cotizaciones que pido, si pido hablar con un asesor y una huella cifrada de mi conexión que sirve para limitar los intentos.',
  'Para qué se usan: (1) identificarme y mostrarme los precios de la lista que me corresponde; (2) atender mis consultas con el asesor virtual y enviarme por correo las cotizaciones que pida; (3) enviarme avisos de mi cuenta, como la creación o el cambio de mi contraseña; (4) analizar de forma estadística cómo se usa el asesor, para mejorar la atención y el catálogo; y (5) revisar la calidad de las respuestas del asesor virtual. El contacto del área comercial para hacerme seguimiento solo ocurre si lo acepto aparte.',
  'Proveedores y transferencia internacional: Interoffice se apoya en proveedores que tratan los datos solo bajo sus instrucciones, todos fuera de Colombia, y autorizo que mis datos se envíen a ellos: Hostinger (Estados Unidos), donde funciona el servidor del sistema; Backblaze (Estados Unidos), que guarda las copias de seguridad cifradas; Cloudflare (Estados Unidos), que protege el sitio; Brevo (Francia), que envía los correos; y OpenAI, Anthropic y Google (Estados Unidos), cuyos servicios de inteligencia artificial procesan lo que escribo al asesor. Antes de enviárselo, el sistema oculta los correos y los números de documento que reconoce.',
  'Cuánto tiempo: las conversaciones con el asesor se borran a los 90 días de creadas; el registro de los cambios de mi cotización, de mis solicitudes de asesor y de lo que busqué sin encontrar, y la huella de mi conexión, a los 90 días. Mis datos de cuenta y mis cotizaciones se guardan mientras tenga mi cuenta; si pido suprimirlos, se borran mis datos y las cotizaciones quedan sin ellos, solo con sus cifras. Las copias de seguridad cifradas guardan lo anterior hasta unos 6 meses más; lo borrado sale de ellas cuando vencen.',
  'Mis derechos: conocer, actualizar, rectificar y suprimir mis datos; pedir prueba de esta autorización y revocarla; saber cómo se usan mis datos; y presentar quejas ante la Superintendencia de Industria y Comercio. Los ejerzo escribiendo a comercial@interoffice.com.co. Las consultas se responden en máximo 10 días hábiles y los reclamos en máximo 15, como fija la ley. No estoy obligado a dar datos sensibles, y esta autorización no los pide.',
  'La política de tratamiento de datos de Interoffice está en la página «Política de tratamiento de datos» de este sitio.',
].join('\n\n');

/**
 * Versión de la autorización aparte y opcional para el seguimiento comercial (decisión del
 * usuario, 2026-12-17). Se acepta o no al registrarse o al aceptar la autorización nueva; sin
 * ella, el cliente usa el asesor igual y no sale con nombre en las listas del tablero.
 */
export const VERSION_SEGUIMIENTO = '2026-12-17';

/** La casilla opcional del seguimiento comercial. Cambiarla exige cambiar `VERSION_SEGUIMIENTO`. */
export const TEXTO_SEGUIMIENTO =
  'Acepto que el área comercial de Interoffice me contacte por correo electrónico, o por WhatsApp al número que le haya dado, sobre las cotizaciones que pedí, los productos que dejé en mi cotización o mi solicitud de hablar con un asesor, y que para eso vea con mi nombre lo que hice en el asesor. Puedo retirar este permiso cuando quiera escribiendo a comercial@interoffice.com.co.';

/** Ruta de la web con la política de tratamiento de datos. */
export const RUTA_POLITICA_DATOS = '/politica-de-datos';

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
  | {
      estado: 'ACCESO';
      nombre: string;
      huella: string;
      etiqueta: string;
      /**
       * No ha aceptado la autorización de datos vigente: la web la muestra antes del asesor y la
       * API no deja usarlo hasta aceptarla (`POST api/cliente/autorizacion`).
       */
      autorizacionPendiente: boolean;
    };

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
