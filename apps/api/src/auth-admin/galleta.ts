/**
 * Cookie de la sesión del admin (docs/03 §2). El prefijo `__Host-` obliga al navegador a
 * exigir Secure y Path=/ y a no aceptar Domain: ningún subdominio puede fijarla ni leerla.
 * SameSite=Strict: no viaja en solicitudes que empiezan en otro sitio.
 */
export const NOMBRE_GALLETA = '__Host-interoffice-admin';

/** Cookie de la sesión del cliente (tarea 3.6, ADR-010), con las mismas reglas. */
export const GALLETA_CLIENTE = '__Host-interoffice-cliente';

const FORMATO_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Lee el token de la cabecera Cookie; `null` si falta o no tiene la forma de un token. */
export function leerToken(
  cabecera: string | undefined,
  nombre: string = NOMBRE_GALLETA,
): string | null {
  if (!cabecera) return null;
  for (const parte of cabecera.split(';')) {
    const igual = parte.indexOf('=');
    if (igual === -1) continue;
    if (parte.slice(0, igual).trim() !== nombre) continue;
    const valor = parte.slice(igual + 1).trim();
    return FORMATO_TOKEN.test(valor) ? valor : null;
  }
  return null;
}

export function galletaDeSesion(
  token: string,
  segundos: number,
  nombre: string = NOMBRE_GALLETA,
): string {
  return `${nombre}=${token}; Path=/; Max-Age=${segundos}; HttpOnly; Secure; SameSite=Strict`;
}

export function galletaBorrada(nombre: string = NOMBRE_GALLETA): string {
  return `${nombre}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
}
