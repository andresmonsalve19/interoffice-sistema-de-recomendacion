import { describe, expect, it } from 'vitest';
import { normalizarDocumento } from './documento.js';

describe('normalizarDocumento', () => {
  it('quita separadores de miles y ceros a la izquierda', () => {
    expect(normalizarDocumento('10.203.040')).toBe('10203040');
    expect(normalizarDocumento(' 0010203040 ')).toBe('10203040');
    expect(normalizarDocumento('1 234 567')).toBe('1234567');
    // Espacio duro (U+00A0), el que pone Excel en algunos formatos de miles.
    expect(normalizarDocumento('1\u00a0234\u00a0567')).toBe('1234567');
    expect(normalizarDocumento('9'.repeat(15))).toBe('9'.repeat(15));
  });

  it('rechaza letras, guiones, ceros solos, vacío y más de 15 dígitos', () => {
    for (const malo of ['', '000', '12A4', '900123456-7', '-123', '1.5e3', '9'.repeat(16)]) {
      expect(normalizarDocumento(malo), malo).toBeNull();
    }
  });

  it('no convierte decimales ni separadores mezclados en otro número', () => {
    const malos = [
      '10\n203\n040',
      '10\t203\t040',
      '10203040,5',
      '1.020.304,00',
      '10,203,040',
      '1.234 567',
      '1.2345',
      '12.34',
    ];
    for (const malo of malos) expect(normalizarDocumento(malo), malo).toBeNull();
  });
});
