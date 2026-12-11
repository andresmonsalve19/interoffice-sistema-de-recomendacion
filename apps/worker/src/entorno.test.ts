import { describe, expect, it } from 'vitest';
import { leerEntorno } from './entorno.js';

describe('leerEntorno (worker)', () => {
  it('acepta una URL de PostgreSQL', () => {
    expect(leerEntorno({ DATABASE_URL: 'postgresql://u:p@db:5432/x' }).NODE_ENV).toBe(
      'development',
    );
  });

  it('falla sin DATABASE_URL', () => {
    expect(() => leerEntorno({})).toThrow(/DATABASE_URL/);
  });
});
