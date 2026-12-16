import { describe, expect, it } from 'vitest';
import { borrar, casillasDe, digitosDe, escribir, escritoEn, valorDe } from './codigo-seis';

describe('casillas del código', () => {
  it('lee y guarda cada número en su casilla', () => {
    expect(casillasDe('')).toEqual(['', '', '', '', '', '']);
    expect(casillasDe('12_456')).toEqual(['1', '2', '', '4', '5', '6']);
    expect(valorDe(['1', '2', '', '4', '5', '6'])).toBe('12_456');
    expect(valorDe(['', '', '', '', '', ''])).toBe('');
    expect(digitosDe(['1', '2', '', '4', '5', '6'])).toBe('12456');
  });

  it('borrar en medio deja el hueco sin correr los demás', () => {
    const { casillas, foco } = borrar(casillasDe('123456'), 2);
    expect(valorDe(casillas)).toBe('12_456');
    expect(foco).toBe(2);
    // Y se puede corregir ese número.
    expect(valorDe(escribir(casillas, 2, '9').casillas)).toBe('129456');
  });

  it('retroceso en una casilla vacía borra la anterior', () => {
    const { casillas, foco } = borrar(casillasDe('12'), 2);
    expect(valorDe(casillas)).toBe('1_____');
    expect(foco).toBe(1);
    expect(borrar(casillasDe(''), 0).foco).toBe(0);
  });

  it('escribir más adelante no corre el número a la izquierda', () => {
    const { casillas, foco } = escribir(casillasDe('12'), 4, '7');
    expect(valorDe(casillas)).toBe('12__7_');
    expect(foco).toBe(5);
  });

  it('escribir sobre una casilla llena la reemplaza', () => {
    expect(valorDe(escribir(casillasDe('123456'), 0, '9').casillas)).toBe('923456');
  });

  it('un código entero pegado en cualquier casilla llena todas desde la primera', () => {
    const { casillas, foco } = escribir(casillasDe('12'), 3, '654 321');
    expect(digitosDe(casillas)).toBe('654321');
    expect(foco).toBe(5);
  });

  it('pegar menos de 6 números llena desde la casilla', () => {
    expect(valorDe(escribir(casillasDe(''), 1, '78').casillas)).toBe('_78___');
    expect(escribir(casillasDe(''), 1, 'abc').casillas).toEqual(casillasDe(''));
  });

  it('reconoce lo que se escribió en una casilla', () => {
    expect(escritoEn('', '7')).toBe('7');
    expect(escritoEn('4', '47')).toBe('7');
    expect(escritoEn('4', '74')).toBe('7');
    expect(escritoEn('4', '44')).toBe('4');
    expect(escritoEn('', '123456')).toBe('123456');
    expect(escritoEn('', 'x')).toBe('');
  });
});
