/** Healthcheck para Docker y Caddy. */
export const dynamic = 'force-dynamic';

export function GET(): Response {
  return Response.json({ estado: 'ok' });
}
