import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { calcularDvNit, esNitValido } from './nit.js';

describe('calcularDvNit', () => {
  it.each([
    // Ejemplo documentado en context/08-clientes-y-asignacion.md
    ['999000001', 2],
    // NIT públicos conocidos (DIAN y Bancolombia)
    ['800197268', 4],
    ['890903938', 8],
  ])('NIT %s → DV %i', (nit, dv) => {
    expect(calcularDvNit(nit)).toBe(dv);
  });

  it('devuelve r cuando el residuo es 0 o 1', () => {
    // 1×3 = 3 → r = 3 → 8 ; 4×3 = 12 → r = 1 → DV 1 ; 0 → r = 0 → DV 0
    expect(calcularDvNit('4')).toBe(1);
    expect(calcularDvNit('0')).toBe(0);
    expect(calcularDvNit('1')).toBe(8);
  });

  it('ignora puntos, espacios y guiones de formato', () => {
    expect(calcularDvNit('800.197.268')).toBe(4);
    expect(calcularDvNit(' 890 903 938 ')).toBe(8);
  });

  it.each(['', 'abc', '12a45', '1234567890123456'])('rechaza %j', (entrada) => {
    expect(() => calcularDvNit(entrada)).toThrow(RangeError);
  });
});

describe('esNitValido', () => {
  it('acepta NIT con DV correcto, separado o en un parámetro', () => {
    expect(esNitValido('800197268', 4)).toBe(true);
    expect(esNitValido('800197268-4')).toBe(true);
    expect(esNitValido('800.197.268-4')).toBe(true);
  });

  it('rechaza DV incorrecto o entradas mal formadas', () => {
    expect(esNitValido('800197268', 5)).toBe(false);
    expect(esNitValido('800197268-5')).toBe(false);
    expect(esNitValido('800197268')).toBe(false);
    expect(esNitValido('abc-1')).toBe(false);
    expect(esNitValido('800197268', 10)).toBe(false);
  });

  it('coincide con todos los NIT ficticios de context/data/clientes-ficticios.csv', () => {
    const csv = readFileSync(
      new URL('../../../../context/data/clientes-ficticios.csv', import.meta.url),
      'utf8',
    );
    const filas = csv
      .trim()
      .split(/\r?\n/)
      .slice(1)
      .map((linea) => linea.split(','))
      .filter((col) => col[1] === 'NIT');
    expect(filas.length).toBeGreaterThan(0);
    for (const [, , numero, dv] of filas) {
      expect(esNitValido(numero ?? '', Number(dv))).toBe(true);
    }
  });
});
