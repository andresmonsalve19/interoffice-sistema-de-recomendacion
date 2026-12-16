import type { NextConfig } from 'next';
import { reenviosApi } from './src/lib/reenvios';

/**
 * Encabezados de seguridad de la web del cliente. La CSP lleva un nonce por solicitud y la pone
 * `src/proxy.ts` (docs/03 §28).
 */
const encabezadosSeguridad = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const config: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
  // El distintivo de desarrollo tapa «Salir» en la barra lateral y en la del celular.
  devIndicators: false,
  // `/api/cliente` a la API local solo en desarrollo; en producción lo enruta Caddy.
  rewrites() {
    return Promise.resolve(
      reenviosApi(process.env.NODE_ENV, process.env['API_DESARROLLO_URL'] || undefined),
    );
  },
  headers() {
    return Promise.resolve([
      { source: '/:path*', headers: encabezadosSeguridad },
      // Cada página lleva su nonce y el estado de la sesión: no se guarda en caché. Los
      // estáticos con hash sí.
      {
        source: '/((?!_next/static|_next/image).*)',
        headers: [{ key: 'Cache-Control', value: 'no-store' }],
      },
      // Las fotos de la entrada y el logo no cambian entre visitas: un día de caché (va después,
      // así que reemplaza el no-store; no llevan hash, por eso no es «immutable»).
      {
        source: '/:carpeta(entrada|marca)/:archivo*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=86400' }],
      },
    ]);
  },
};

export default config;
