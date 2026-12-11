import { describe, expect, it } from 'vitest';
import { leerEntorno } from './entorno.js';

describe('leerEntorno', () => {
  it('aplica valores por defecto', () => {
    const entorno = leerEntorno({ DATABASE_URL: 'postgres://u:p@localhost:5432/db' });
    expect(entorno).toMatchObject({ NODE_ENV: 'development', API_PUERTO: 4000 });
  });

  it('falla si falta DATABASE_URL, sin imprimir valores', () => {
    expect(() => leerEntorno({ API_PUERTO: '4000' })).toThrow(/DATABASE_URL/);
  });

  it('rechaza una URL que no es de PostgreSQL', () => {
    expect(() => leerEntorno({ DATABASE_URL: 'mysql://secreto@host/db' })).toThrow(
      /^Variables de entorno inválidas o faltantes: DATABASE_URL$/,
    );
  });
});
