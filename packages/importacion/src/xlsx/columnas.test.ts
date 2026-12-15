import { describe, expect, it } from 'vitest';
import { COLUMNA_MAXIMA, letrasDeColumna, numeroDeColumna } from './columnas.js';

describe('columnas', () => {
  it('convierte letras en número y de vuelta', () => {
    for (const [letras, numero] of [
      ['A', 1],
      ['Z', 26],
      ['AA', 27],
      ['AZ', 52],
      ['ZZ', 702],
      ['AAA', 703],
      ['XFD', COLUMNA_MAXIMA],
    ] as const) {
      expect(numeroDeColumna(letras)).toBe(numero);
      expect(letrasDeColumna(numero)).toBe(letras);
    }
  });

  it('acepta minúsculas', () => {
    expect(numeroDeColumna('xfd')).toBe(COLUMNA_MAXIMA);
  });

  it('todas las columnas de Excel van y vuelven', () => {
    for (let n = 1; n <= COLUMNA_MAXIMA; n++) expect(numeroDeColumna(letrasDeColumna(n))).toBe(n);
  });

  it('rechaza un número de columna que no existe', () => {
    expect(() => letrasDeColumna(0)).toThrow(RangeError);
    expect(() => letrasDeColumna(1.5)).toThrow(RangeError);
  });
});
