/**
 * Salida de respaldo del panel (docs/03 §17): si la API no responde al cerrar la sesión, el
 * propio servidor del panel borra la cookie en este navegador. La sesión del servidor no se
 * revoca así: vence sola por inactividad (30 min). Mismo nombre y atributos que la API
 * (apps/api/src/auth-admin/galleta.ts); el navegador solo la reemplaza si coinciden.
 */
export const COOKIE_SESION = '__Host-interoffice-admin';
export const COOKIE_BORRADA = `${COOKIE_SESION}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;

/**
 * La solicitud sale del panel mismo. `Sec-Fetch-Site` lo dicen todos los navegadores actuales;
 * si falta, se compara `Origin` con `Host` (Caddy conserva el `Host` original).
 */
export function vieneDelPanel(cabeceras: Headers): boolean {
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
