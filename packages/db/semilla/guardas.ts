/**
 * Guardas del seed ficticio: solo corre en desarrollo o pruebas y contra una base de datos
 * local (o el servicio `postgres` de Docker/CI). Son listas blancas: cualquier otro valor
 * (`production`, `staging`, un host remoto) se rechaza.
 * Límite conocido: un túnel SSH a producción se ve como `localhost` y ninguna guarda del lado
 * del cliente lo detecta; lo cierra solo un marcador de entorno en la propia BD (context/12 C7).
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
  let parametros: URLSearchParams;
  try {
    ({ hostname: host, searchParams: parametros } = new URL(url));
  } catch {
    throw new Error('DATABASE_URL no es una URL válida.');
  }
  // El driver (pg-connection-string) deja que ?host= o ?hostaddr= reemplacen el host de la URL.
  if (parametros.has('host') || parametros.has('hostaddr')) {
    throw new Error('DATABASE_URL no puede fijar el host por parámetros (?host=, ?hostaddr=).');
  }
  if (!HOSTS_PERMITIDOS.has(host)) {
    throw new Error(
      `El seed ficticio solo corre contra una base local (host "${host}" no permitido).`,
    );
  }
  return url;
}
