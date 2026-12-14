import { describe, expect, it } from 'vitest';
import { alertasAlcanzadas, mesEnColombia, topeAlcanzado } from './gasto.js';

describe('mesEnColombia', () => {
  it('usa la hora de Colombia (UTC−5): el 1 de enero a las 3 UTC sigue en diciembre', () => {
    const r = mesEnColombia(new Date('2027-01-01T03:00:00Z'));
    expect(r.mes).toBe('2026-12');
    expect(r.inicioMes.toISOString()).toBe('2026-12-01T05:00:00.000Z');
    expect(r.finMes.toISOString()).toBe('2027-01-01T05:00:00.000Z');
  });

  it('a las 5 UTC del 1 ya es el mes nuevo', () => {
    expect(mesEnColombia(new Date('2027-01-01T05:00:00Z')).mes).toBe('2027-01');
  });
});

describe('umbrales', () => {
  it('un gasto justo en el umbral lo alcanza (sin errores de coma flotante)', () => {
    expect(alertasAlcanzadas(0.7, 1, [50, 70, 90])).toEqual([50, 70]);
    expect(alertasAlcanzadas(69.999999, 100, [70])).toEqual([]);
  });

  it('el tope se alcanza solo al 100 % y un tope de 0 no es tope', () => {
    expect(topeAlcanzado(49.999999, 50)).toBe(false);
    expect(topeAlcanzado(50, 50)).toBe(true);
    expect(topeAlcanzado(10, 0)).toBe(false);
  });
});
