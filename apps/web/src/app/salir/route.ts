import { COOKIE_BORRADA, vieneDeLaWeb } from '../../lib/salida-local';

/** Salida de respaldo: ver `lib/salida-local.ts`. Solo POST y solo desde la web. */
export const dynamic = 'force-dynamic';

export function POST(solicitud: Request): Response {
  if (!vieneDeLaWeb(solicitud.headers)) {
    return new Response(null, { status: 403 });
  }
  return new Response(null, {
    status: 204,
    headers: { 'Set-Cookie': COOKIE_BORRADA, 'Cache-Control': 'no-store' },
  });
}
