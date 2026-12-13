import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const { claveSitioTurnstile, TURNSTILE_CLAVE_PRUEBA } = await import('./configuracion');

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('claveSitioTurnstile', () => {
  it('en desarrollo, sin clave, usa la de prueba', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('TURNSTILE_SITE_KEY', '');
    expect(claveSitioTurnstile()).toBe(TURNSTILE_CLAVE_PRUEBA);
  });

  it('en producción exige una clave que no sea de prueba', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('TURNSTILE_SITE_KEY', '');
    expect(() => claveSitioTurnstile()).toThrow('Falta TURNSTILE_SITE_KEY');
    for (const prueba of [
      '1x00000000000000000000AA',
      '2x00000000000000000000AB',
      '3x00000000000000000000FF',
    ]) {
      vi.stubEnv('TURNSTILE_SITE_KEY', prueba);
      expect(() => claveSitioTurnstile(), prueba).toThrow('clave de prueba');
    }
    vi.stubEnv('TURNSTILE_SITE_KEY', '0x4AAAAAAAreal');
    expect(claveSitioTurnstile()).toBe('0x4AAAAAAAreal');
  });

  it('el build de producción local (compose de desarrollo) puede declarar la de prueba', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('TURNSTILE_SITE_KEY', TURNSTILE_CLAVE_PRUEBA);
    vi.stubEnv('TURNSTILE_PRUEBA_LOCAL', 'si');
    expect(claveSitioTurnstile()).toBe(TURNSTILE_CLAVE_PRUEBA);
  });
});
