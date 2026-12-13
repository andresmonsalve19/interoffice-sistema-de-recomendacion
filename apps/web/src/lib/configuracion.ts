import 'server-only';

/** Clave de sitio de prueba de Cloudflare: siempre aprueba (solo desarrollo). */
export const TURNSTILE_CLAVE_PRUEBA = '1x00000000000000000000AA';

/** Las claves de sitio de prueba de Cloudflare (aprueban, fallan o piden interacción siempre). */
const CLAVES_PRUEBA = /^[123]x0{20}[A-F]{2}$/;

/**
 * Clave pública del widget de Turnstile. Se lee en cada solicitud (no en el build) para que la
 * misma imagen sirva con la clave de producción. En producción es obligatoria: sin ella la
 * identificación no se muestra, en vez de usar la de prueba (que la API rechaza fuera de
 * localhost).
 */
export function claveSitioTurnstile(): string {
  const clave = process.env['TURNSTILE_SITE_KEY']?.trim();
  const produccion = process.env.NODE_ENV === 'production';
  // El compose de desarrollo corre el build de producción en localhost: lo declara con
  // TURNSTILE_PRUEBA_LOCAL. La API igual rechaza el secreto de prueba fuera de localhost.
  const pruebaLocal = process.env['TURNSTILE_PRUEBA_LOCAL'] === 'si';
  if (clave && produccion && !pruebaLocal && CLAVES_PRUEBA.test(clave)) {
    throw new Error('TURNSTILE_SITE_KEY es una clave de prueba: no sirve en producción.');
  }
  if (clave) return clave;
  if (produccion) {
    throw new Error('Falta TURNSTILE_SITE_KEY: la identificación del cliente no puede mostrarse.');
  }
  return TURNSTILE_CLAVE_PRUEBA;
}
