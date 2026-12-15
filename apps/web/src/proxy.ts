import { type NextRequest, NextResponse } from 'next/server';
import { nuevoNonce, politicaCsp } from './lib/csp';

/**
 * CSP con nonce en cada página (docs/03 §28). Next lee el nonce de la cabecera de la solicitud
 * y lo pone en sus propios scripts; las páginas se generan en cada solicitud (layout raíz).
 */
export function proxy(solicitud: NextRequest) {
  const nonce = nuevoNonce();
  const politica = politicaCsp(nonce, process.env.NODE_ENV === 'development');

  const cabeceras = new Headers(solicitud.headers);
  cabeceras.set('x-nonce', nonce);
  cabeceras.set('Content-Security-Policy', politica);

  const respuesta = NextResponse.next({ request: { headers: cabeceras } });
  respuesta.headers.set('Content-Security-Policy', politica);
  return respuesta;
}

/**
 * Ni la API (la sirve otro proceso), ni los estáticos, ni el healthcheck. `api` se excluye
 * solo como segmento completo: una página `/apis` sí lleva CSP. Las precargas también pasan por
 * aquí: una respuesta sin nonce no podría ejecutar sus scripts.
 */
export const config = {
  matcher: ['/((?!api/|api$|_next/static|_next/image|healthz$|favicon.ico$|robots.txt$).*)'],
};
