import { describe, expect, it } from 'vitest';
import { nuevoNonce, ORIGEN_TURNSTILE, politicaCsp } from './csp';

function directivas(politica: string): Map<string, string> {
  return new Map(
    politica.split('; ').map((d) => {
      const [nombre = '', ...valores] = d.split(' ');
      return [nombre, valores.join(' ')];
    }),
  );
}

describe('politicaCsp', () => {
  it('en producción: scripts solo con nonce, sin eval ni estilos en línea', () => {
    const csp = directivas(politicaCsp('abc', false));
    expect(csp.get('script-src')).toContain("'nonce-abc'");
    expect(csp.get('script-src')).toContain("'strict-dynamic'");
    expect(csp.get('script-src')).not.toContain('unsafe-eval');
    expect(csp.get('script-src')).not.toContain('unsafe-inline');
    expect(csp.get('style-src')).toBe("'self' 'nonce-abc'");
    expect(csp.get('frame-ancestors')).toBe("'none'");
    expect(csp.get('object-src')).toBe("'none'");
    expect(csp.get('base-uri')).toBe("'none'");
    expect(csp.get('frame-src')).toBe(ORIGEN_TURNSTILE);
    expect(csp.get('connect-src')).toBe("'self'");
    expect(csp.has('upgrade-insecure-requests')).toBe(false);
  });

  it('en desarrollo permite eval y estilos de la recarga en caliente', () => {
    const csp = directivas(politicaCsp('abc', true));
    expect(csp.get('script-src')).toContain("'unsafe-eval'");
    expect(csp.get('style-src')).toContain("'unsafe-inline'");
  });
});

describe('nuevoNonce', () => {
  it('128 bits en base64, distinto cada vez', () => {
    const a = nuevoNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(nuevoNonce()).not.toBe(a);
  });
});
