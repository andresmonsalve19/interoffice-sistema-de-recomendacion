import { describe, expect, it } from 'vitest';
import { textoEnUso } from './eliminar-producto';
import { numerosDePagina } from './tabla';

describe('numerosDePagina', () => {
  it('con una sola página muestra solo esa', () => {
    expect(numerosDePagina(1, 1)).toEqual([1]);
  });

  it('al empezar muestra las tres primeras, el salto y la última, como el diseño', () => {
    expect(numerosDePagina(1, 35)).toEqual([1, 2, 3, null, 35]);
  });

  it('al terminar muestra la primera, el salto y las tres últimas', () => {
    expect(numerosDePagina(35, 35)).toEqual([1, null, 33, 34, 35]);
  });

  it('en medio muestra la actual con sus vecinas y un salto a cada lado', () => {
    expect(numerosDePagina(10, 35)).toEqual([1, null, 9, 10, 11, null, 35]);
  });

  it('si falta una sola página la pone en vez del salto', () => {
    expect(numerosDePagina(4, 35)).toEqual([1, 2, 3, 4, 5, null, 35]);
    expect(numerosDePagina(3, 5)).toEqual([1, 2, 3, 4, 5]);
  });

  it('una página fuera de rango no inventa números', () => {
    expect(numerosDePagina(9, 3)).toEqual([1, 2, 3]);
  });
});

describe('textoEnUso', () => {
  it('una cotización', () => {
    expect(textoEnUso({ cotizaciones: 1, paquetes: 0 })).toBe(
      'Está en 1 cotización y borrarlo la dañaría.',
    );
  });

  it('varias cotizaciones, con puntos de mil', () => {
    expect(textoEnUso({ cotizaciones: 1200, paquetes: 0 })).toBe(
      'Está en 1.200 cotizaciones y borrarlo las dañaría.',
    );
  });

  it('un paquete', () => {
    expect(textoEnUso({ cotizaciones: 0, paquetes: 1 })).toBe(
      'Está en 1 paquete y borrarlo lo dañaría.',
    );
  });

  it('cotizaciones y paquetes juntos', () => {
    expect(textoEnUso({ cotizaciones: 18, paquetes: 2 })).toBe(
      'Está en 18 cotizaciones y 2 paquetes y borrarlo los dañaría.',
    );
  });
});
