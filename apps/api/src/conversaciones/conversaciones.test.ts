import { describe, expect, it } from 'vitest';
import { esquemaFiltroConversaciones, rangoDias } from './conversaciones.esquemas.js';
import { extracto } from './conversaciones.service.js';

describe('rangoDias', () => {
  it('toma los dos días completos en la hora de Colombia (UTC−5)', () => {
    expect(rangoDias('2032-03-01', '2032-03-31')).toEqual({
      gte: new Date('2032-03-01T05:00:00Z'),
      lt: new Date('2032-04-01T05:00:00Z'),
    });
  });

  it('sin fechas no pone límites', () => {
    expect(rangoDias(undefined, undefined)).toEqual({});
    expect(rangoDias(undefined, '2032-12-31')).toEqual({ lt: new Date('2033-01-01T05:00:00Z') });
  });
});

describe('esquemaFiltroConversaciones', () => {
  it('acepta el mismo día como desde y hasta, y rechaza las fechas al revés', () => {
    expect(
      esquemaFiltroConversaciones.safeParse({ desde: '2032-03-01', hasta: '2032-03-01' }).success,
    ).toBe(true);
    expect(
      esquemaFiltroConversaciones.safeParse({ desde: '2032-03-02', hasta: '2032-03-01' }).success,
    ).toBe(false);
  });
});

describe('extracto', () => {
  it('deja igual un texto corto y recorta uno largo con puntos suspensivos', () => {
    expect(extracto('hola', 5)).toBe('hola');
    expect(extracto('hola mundo', 5)).toBe('hola…');
  });
});
