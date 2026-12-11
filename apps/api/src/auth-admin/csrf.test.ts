import { describe, expect, it } from 'vitest';
import { csrfValido, esCambio, tokenCsrf } from './csrf.js';

const TOKEN = 'a'.repeat(43);

describe('csrf', () => {
  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'post', 'PROPFIND'])('%s es un cambio', (metodo) => {
    expect(esCambio(metodo)).toBe(true);
  });

  it.each(['GET', 'HEAD', 'OPTIONS', 'get'])('%s no es un cambio', (metodo) => {
    expect(esCambio(metodo)).toBe(false);
  });

  it('el token depende de la sesión y no revela el de la cookie', () => {
    const token = tokenCsrf(TOKEN);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(token).not.toBe(TOKEN);
    expect(tokenCsrf('b'.repeat(43))).not.toBe(token);
  });

  it.each([
    ['el correcto', tokenCsrf(TOKEN), true],
    ['otro', tokenCsrf('b'.repeat(43)), false],
    ['más corto', tokenCsrf(TOKEN).slice(1), false],
    ['repetido (lista)', [tokenCsrf(TOKEN), tokenCsrf(TOKEN)], false],
    ['ausente', undefined, false],
  ])('valida %s', (_caso, recibido, esperado) => {
    expect(csrfValido(TOKEN, recibido)).toBe(esperado);
  });
});
