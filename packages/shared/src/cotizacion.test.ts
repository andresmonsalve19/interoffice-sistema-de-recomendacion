import { describe, expect, it } from 'vitest';
import { conIva } from './asesor.js';
import { minutosMaximosEnvioCotizacion, numeroVisible, pesos, totalesDe } from './cotizacion.js';

describe('totalesDe', () => {
  it('suma sin IVA, IVA por unidad redondeado y total', () => {
    expect(
      totalesDe([
        { precioSinIva: 410_000, cantidad: 2 },
        { precioSinIva: 12_345, cantidad: 3 },
      ]),
    ).toEqual({
      subtotal: 820_000 + 37_035,
      // 77.900 × 2 + 2.346 (2.345,55 redondeado) × 3
      iva: 155_800 + 7_038,
      total: 820_000 + 37_035 + 155_800 + 7_038,
    });
  });

  it('el total de una línea es el precio con IVA por unidad por la cantidad', () => {
    const { total } = totalesDe([{ precioSinIva: 12_345, cantidad: 7 }]);
    expect(total).toBe(conIva(12_345) * 7);
  });

  it('sin líneas da ceros', () => {
    expect(totalesDe([])).toEqual({ subtotal: 0, iva: 0, total: 0 });
  });
});

describe('numeroVisible', () => {
  it('rellena con ceros hasta 6 dígitos', () => {
    expect(numeroVisible(123)).toBe('000123');
    expect(numeroVisible(1_234_567)).toBe('1234567');
  });
});

describe('pesos', () => {
  it('sin centavos, con puntos de miles y espacio duro tras el signo', () => {
    expect(pesos(410_000)).toBe('$\u00a0410.000');
    expect(pesos(0)).toBe('$\u00a00');
  });
});

describe('minutosMaximosEnvioCotizacion', () => {
  it('suma las esperas al tope del azar y cada intento a su tope', () => {
    // 4 reintentos: 120 + 240 + 480 + 960 s = 30 min; 5 intentos de 5 min = 25 min.
    expect(minutosMaximosEnvioCotizacion()).toBe(55);
    expect(
      minutosMaximosEnvioCotizacion({ retryLimit: 0, retryDelay: 60, expireInSeconds: 90 }),
    ).toBe(2);
  });
});
