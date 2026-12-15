import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';

/**
 * Defensa contra CSRF en el admin (docs/03 §12), encima de la cookie SameSite=Strict y de
 * aceptar solo JSON:
 *
 * 1. Ninguna solicitud bajo `/admin-api` puede venir de otro sitio (`Sec-Fetch-Site`). Todo
 *    cambio (método que no sea GET, HEAD u OPTIONS) exige además la cabecera `Origin` exacta
 *    del panel (`ADMIN_ORIGEN`) y, si viene `Sec-Fetch-Site`, que sea `same-origin`.
 * 2. Si la ruta usa la sesión, exige además `X-CSRF-Token`: un HMAC del token de la cookie.
 *    El panel lo recibe en el cuerpo de las respuestas (no en una cookie legible) y otra
 *    página no puede leerlo ni calcularlo sin el token, que es HttpOnly. No se guarda nada.
 */
export const CABECERA_CSRF = 'x-csrf-token';

const METODOS_SEGUROS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function esCambio(metodo: string): boolean {
  return !METODOS_SEGUROS.has(metodo.toUpperCase());
}

/** El token CSRF de una sesión. Distinto del de la cookie y sin revelarlo. */
export function tokenCsrf(tokenSesion: string): string {
  return createHmac('sha256', tokenSesion).update('interoffice-admin-csrf').digest('base64url');
}

/** Compara en tiempo constante. Una cabecera repetida (array) no vale. */
export function csrfValido(tokenSesion: string, recibido: unknown): boolean {
  if (typeof recibido !== 'string') return false;
  const esperado = Buffer.from(tokenCsrf(tokenSesion));
  const dado = Buffer.from(recibido);
  return dado.length === esperado.length && timingSafeEqual(dado, esperado);
}

/**
 * `Sec-Fetch-Site` (si el navegador lo manda) en cualquier solicitud del admin: solo del mismo
 * origen o escrita a mano en la barra (`none`). Sin la cabecera (otros clientes) se permite.
 */
export function sitioPermitido(peticion: FastifyRequest): boolean {
  const sitio = peticion.headers['sec-fetch-site'];
  return sitio === undefined || sitio === 'same-origin' || sitio === 'none';
}

/** ¿La solicitud viene del panel? Sin `Origin` no se acepta: el panel siempre lo manda. */
export function origenValido(peticion: FastifyRequest, adminOrigen: string): boolean {
  const { origin, 'sec-fetch-site': sitio } = peticion.headers;
  if (origin !== adminOrigen) return false;
  return sitio === undefined || sitio === 'same-origin';
}
