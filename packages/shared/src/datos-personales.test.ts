import { describe, expect, it } from 'vitest';
import { quitarDatosPersonales } from './datos-personales.js';

describe('quitarDatosPersonales', () => {
  it.each([
    ['soy 900123456, busco silla gerente', 'soy , busco silla gerente'],
    ['mi correo es ana.perez@ejemplo.co y busco malla', 'mi correo es y busco malla'],
    ['cédula 1.234.567.890 silla', 'cédula silla'],
    ['NIT 900.123.456-7', 'NIT'],
    ['llámame al +57 300 123 4567', 'llámame al'],
    ['+573001234567 rodachinas', 'rodachinas'],
  ])('quita los datos de «%s»', (entrada, esperado) => {
    expect(quitarDatosPersonales(entrada)).toBe(esperado);
  });

  it.each([
    'silla EJ-260 con brazos',
    'BR002PP',
    'pistón 120 mm clase 4',
    'kit 2 brazos',
    'DC-660',
  ])('deja «%s» igual', (texto) => {
    expect(quitarDatosPersonales(texto)).toBe(texto);
  });

  it('puede dejar el texto vacío', () => {
    expect(quitarDatosPersonales('  3001234567 ')).toBe('');
  });
});
