/** Tokens de inyección de la identificación del cliente (identificacion.module.ts). */

/** `Huellas`: los HMAC con claves derivadas de MASTER_KEY. */
export const HUELLAS = Symbol('HUELLAS');

/** `VerificadorTurnstile`: Cloudflare en la app; uno falso en las pruebas. */
export const TURNSTILE = Symbol('TURNSTILE');

/** `EnviadorCorreo`: SMTP en la app; uno en memoria en las pruebas. */
export const CORREO = Symbol('CORREO');

/** Tiempo mínimo de respuesta en ms (0 en las pruebas). */
export const TIEMPO_MINIMO = Symbol('TIEMPO_MINIMO');
