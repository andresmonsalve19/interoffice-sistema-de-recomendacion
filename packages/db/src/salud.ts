import pg from 'pg';

export type EstadoBaseDeDatos = 'ok' | 'error';

/**
 * Comprueba que PostgreSQL responde y que la extensión pgvector está disponible.
 * Se usa en el healthcheck de la API. Nunca lanza: devuelve 'error'.
 * Tarea 2.6: cuando la migración de embeddings cree la extensión, cambiar a `pg_extension`
 * (instalada, no solo disponible).
 */
export async function comprobarBaseDeDatos(
  urlConexion: string,
  tiempoMaximoMs = 3000,
): Promise<EstadoBaseDeDatos> {
  const cliente = new pg.Client({
    connectionString: urlConexion,
    connectionTimeoutMillis: tiempoMaximoMs,
    query_timeout: tiempoMaximoMs,
  });
  try {
    await cliente.connect();
    const resultado = await cliente.query<{ disponible: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') AS disponible",
    );
    return resultado.rows[0]?.disponible === true ? 'ok' : 'error';
  } catch {
    return 'error';
  } finally {
    await cliente.end().catch(() => undefined);
  }
}
