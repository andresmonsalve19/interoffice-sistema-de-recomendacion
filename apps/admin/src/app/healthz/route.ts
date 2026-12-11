/**
 * Healthcheck del contenedor (Docker). Fuera de /api/* porque Caddy envía
 * esa ruta a la API (docs/02-arquitectura.md).
 */
export const dynamic = 'force-dynamic';

export function GET(): Response {
  return Response.json({ estado: 'ok' });
}
