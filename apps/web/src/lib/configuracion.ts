import 'server-only';

/** Clave de sitio de prueba de Cloudflare: siempre aprueba (solo desarrollo). */
export const TURNSTILE_CLAVE_PRUEBA = '1x00000000000000000000AA';

/**
 * Clave pública del widget de Turnstile. Se lee en cada solicitud (no en el build) para que la
 * misma imagen sirva con la clave de producción. En producción es obligatoria: sin ella la
 * identificación no se muestra, en vez de usar la de prueba (que la API rechaza fuera de
 * localhost).
 */
export function claveSitioTurnstile(): string {
  const clave = process.env['TURNSTILE_SITE_KEY']?.trim();
  if (clave) return clave;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Falta TURNSTILE_SITE_KEY: la identificación del cliente no puede mostrarse.');
  }
  return TURNSTILE_CLAVE_PRUEBA;
}
