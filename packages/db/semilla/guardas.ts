/**
 * Guardas del seed ficticio: solo corre en desarrollo o pruebas y contra una base de datos
 * local (o el servicio `postgres` de Docker/CI). Son listas blancas: cualquier otro valor
 * (`production`, `staging`, un host remoto o un túnel a producción) se rechaza.
 * El seed del piloto (tarea 8.7), si se necesita, es una decisión aparte (docs/05).
 */
const ENTORNOS_PERMITIDOS = new Set(['development', 'test']);
const HOSTS_PERMITIDOS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', 'postgres']);

export function validarEntornoSemilla(entorno: NodeJS.ProcessEnv): string {
  const nodeEnv = entorno.NODE_ENV ?? '';
  if (!ENTORNOS_PERMITIDOS.has(nodeEnv)) {
    throw new Error(
      `El seed ficticio solo corre con NODE_ENV=development o test (llegó "${nodeEnv}").`,
    );
  }

  const url = entorno.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL (rol de la aplicación).');

  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    throw new Error('DATABASE_URL no es una URL válida.');
  }
  if (!HOSTS_PERMITIDOS.has(host)) {
    throw new Error(
      `El seed ficticio solo corre contra una base local (host "${host}" no permitido).`,
    );
  }
  return url;
}
