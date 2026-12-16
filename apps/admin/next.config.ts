import type { NextConfig } from 'next';
import { reenviosApi } from './src/lib/reenvios';

/**
 * Encabezados de seguridad del admin: más estrictos que el sitio público. Nunca se indexa.
 * La CSP lleva un nonce por solicitud y la pone `src/proxy.ts` (docs/03 §17).
 */
const encabezadosSeguridad = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const config: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  // Sin el indicador de Next en desarrollo: tapa el menú de la cuenta en las capturas de diseño.
  devIndicators: false,
  reactStrictMode: true,
  // `/admin-api` a la API local solo en desarrollo; en producción lo enruta Caddy.
  rewrites() {
    return Promise.resolve(
      reenviosApi(process.env.NODE_ENV, process.env['API_DESARROLLO_URL'] || undefined),
    );
  },
  headers() {
    return Promise.resolve([
      { source: '/:path*', headers: encabezadosSeguridad },
      // Páginas y datos del admin nunca se guardan en caché; los estáticos con hash sí.
      {
        source: '/((?!_next/static|_next/image).*)',
        headers: [{ key: 'Cache-Control', value: 'no-store' }],
      },
    ]);
  },
};

export default config;
