import type { NextConfig } from 'next';

/**
 * Encabezados de seguridad del admin: más estrictos que el sitio público.
 * Nunca se indexa. Login + TOTP y CSP con nonce llegan en las fases 3 y 4 (docs/03-seguridad.md).
 */
const encabezadosSeguridad = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Cache-Control', value: 'no-store' },
];

const config: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
  headers() {
    return Promise.resolve([{ source: '/:path*', headers: encabezadosSeguridad }]);
  },
};

export default config;
