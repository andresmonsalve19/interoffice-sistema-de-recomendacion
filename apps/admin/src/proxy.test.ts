import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { describe, expect, it } from 'vitest';
import { reenviosApi } from './lib/reenvios';
import { config } from './proxy';

const pasa = (url: string, headers?: Record<string, string>) =>
  unstable_doesMiddlewareMatch({
    config,
    url,
    ...(headers ? { headers } : {}),
  });

describe('rutas que llevan CSP con nonce (proxy.ts)', () => {
  it('las páginas del panel y del login, también las precargas', () => {
    expect(pasa('/')).toBe(true);
    expect(pasa('/ingresar')).toBe(true);
    expect(pasa('/cuenta')).toBe(true);
    expect(pasa('/cuenta', { 'next-router-prefetch': '1' })).toBe(true);
  });

  it('una página que empieza como la API sigue llevando CSP', () => {
    expect(pasa('/admin-apis')).toBe(true);
    expect(pasa('/healthz-falso')).toBe(true);
  });

  it('no la API, ni los estáticos, ni el healthcheck', () => {
    expect(pasa('/admin-api')).toBe(false);
    expect(pasa('/admin-api/auth/sesion')).toBe(false);
    expect(pasa('/_next/static/chunks/a.js')).toBe(false);
    expect(pasa('/healthz')).toBe(false);
    expect(pasa('/robots.txt')).toBe(false);
  });
});

describe('reenvíos a la API local', () => {
  it('solo existen en desarrollo (en producción lo hace Caddy)', () => {
    expect(reenviosApi('production')).toEqual([]);
    expect(reenviosApi('test')).toEqual([]);
    expect(reenviosApi(undefined)).toEqual([]);
    expect(reenviosApi('development', 'http://localhost:4001')).toEqual([
      { source: '/admin-api/:ruta*', destination: 'http://localhost:4001/admin-api/:ruta*' },
    ]);
  });
});
