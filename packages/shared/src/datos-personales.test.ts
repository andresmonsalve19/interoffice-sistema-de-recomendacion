import { describe, expect, it } from 'vitest';
import {
  numerosLargos,
  ocultarDatosPersonales,
  quitarDatosPersonales,
} from './datos-personales.js';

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

describe('ocultarDatosPersonales', () => {
  it('cambia cada dato por su marca y conserva los saltos de línea', () => {
    expect(
      ocultarDatosPersonales(
        'Soy NIT 900.123.456-7\nescríbame a ana@ejemplo.co o al +57 300 123 4567',
      ),
    ).toBe('Soy NIT [número]\nescríbame a [correo] o al [número]');
  });

  it('deja los códigos de producto que se le piden conservar', () => {
    const texto = 'busco el 001-0102-000273 y no el 300 123 4567';
    expect(ocultarDatosPersonales(texto, new Set(['001-0102-000273']))).toBe(
      'busco el 001-0102-000273 y no el [número]',
    );
  });

  it('no toca referencias, cantidades ni medidas', () => {
    const texto = 'Necesito 25 sillas EJ-260 con pistón de 120 mm y BR002PP.';
    expect(ocultarDatosPersonales(texto)).toBe(texto);
  });
});

describe('numerosLargos', () => {
  it('da los candidatos a código sin repetir, sin los del correo ni los que llevan +', () => {
    expect(
      numerosLargos('el 001-0102-000273, otra vez 001-0102-000273, 1234567@x.co y +573001234567'),
    ).toEqual(['001-0102-000273']);
  });
});
