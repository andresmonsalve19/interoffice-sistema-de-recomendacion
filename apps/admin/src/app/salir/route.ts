import { COOKIE_BORRADA, vieneDelPanel } from '../../lib/salida-local';

/** Salida de respaldo: ver `lib/salida-local.ts`. Solo POST y solo desde el panel. */
export const dynamic = 'force-dynamic';

export function POST(solicitud: Request): Response {
  if (!vieneDelPanel(solicitud.headers)) {
    return new Response(null, { status: 403 });
  }
  return new Response(null, {
    status: 204,
    headers: { 'Set-Cookie': COOKIE_BORRADA, 'Cache-Control': 'no-store' },
  });
}
