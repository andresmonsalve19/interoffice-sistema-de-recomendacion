/**
 * Salida de respaldo de la web (docs/03 §28): si la API no responde al salir, el propio
 * servidor de la web borra la cookie en este navegador. La sesión del servidor no se revoca así:
 * vence sola a las 12 horas (context/12 B32). Mismo nombre y atributos que la API
 * (apps/api/src/auth-admin/galleta.ts, `GALLETA_CLIENTE`); el navegador solo la reemplaza si
 * coinciden.
 */
export const COOKIE_SESION = '__Host-interoffice-cliente';
export const COOKIE_BORRADA = `${COOKIE_SESION}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;

/**
 * La solicitud sale de la web misma. `Sec-Fetch-Site` lo dicen todos los navegadores actuales;
 * si falta, se compara `Origin` con `Host` (Caddy conserva el `Host` original).
 */
export function vieneDeLaWeb(cabeceras: Headers): boolean {
  const sitio = cabeceras.get('sec-fetch-site');
  if (sitio !== null) return sitio === 'same-origin';
  const origen = cabeceras.get('origin');
  const anfitrion = cabeceras.get('host');
  if (origen === null || anfitrion === null) return false;
  try {
    return new URL(origen).host === anfitrion;
  } catch {
    return false;
  }
}
