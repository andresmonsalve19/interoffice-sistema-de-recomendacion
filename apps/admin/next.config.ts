import type { NextConfig } from 'next';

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

/**
 * En desarrollo, `/admin-api/*` pasa a la API local para que el panel la llame en su mismo
 * origen (cookie `__Host-` y `Origin` exacto, docs/03 §12). En producción lo hace Caddy: el
 * build no lleva esta regla.
 */
const apiDesarrollo = process.env['API_DESARROLLO_URL'] ?? 'http://localhost:4000';

const config: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
  rewrites() {
    if (process.env.NODE_ENV === 'production') return Promise.resolve([]);
    return Promise.resolve([
      { source: '/admin-api/:ruta*', destination: `${apiDesarrollo}/admin-api/:ruta*` },
    ]);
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
