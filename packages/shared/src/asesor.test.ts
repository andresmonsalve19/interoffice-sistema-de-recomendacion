import { describe, expect, it } from 'vitest';
import { conIva, ivaDe } from './asesor.js';

describe('IVA de los precios', () => {
  it('suma el 19 % al valor sin IVA', () => {
    expect(ivaDe(410_000)).toBe(77_900);
    expect(conIva(410_000)).toBe(487_900);
  });

  it('redondea al peso', () => {
    expect(ivaDe(1_001)).toBe(190); // 190,19
    expect(ivaDe(1_003)).toBe(191); // 190,57
    expect(conIva(0)).toBe(0);
  });
});
