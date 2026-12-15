import { describe, expect, it } from 'vitest';
import {
  avisosDePrecio,
  type DatosPrecio,
  limitesVigencia,
  nombreUso,
  type PrecioModelo,
  textoPrecio,
  validarPrecio,
  type ValoresPrecio,
} from './precios';

const BASE: ValoresPrecio = {
  proveedor: 'OPENAI',
  modelo: 'gpt-prueba',
  usdPorMTokIn: '0,4',
  usdPorMTokOut: '1.6',
  usdPorMTokCacheLectura: '',
  usdPorMTokCacheEscritura: '',
  vigenteDesde: '',
};

describe('validarPrecio', () => {
  it('acepta coma o punto y deja la caché sin precio propio', () => {
    expect(validarPrecio(BASE)).toEqual({
      datos: {
        proveedor: 'OPENAI',
        modelo: 'gpt-prueba',
        usdPorMTokIn: 0.4,
        usdPorMTokOut: 1.6,
        usdPorMTokCacheLectura: null,
        usdPorMTokCacheEscritura: null,
      },
    });
  });

  it('arma la vigencia con la hora de Colombia', () => {
    const resultado = validarPrecio({
      ...BASE,
      usdPorMTokCacheLectura: '0,000001',
      vigenteDesde: '2027-01-01T00:00',
    });
    expect(resultado).toMatchObject({
      datos: { usdPorMTokCacheLectura: 0.000001, vigenteDesde: '2027-01-01T00:00:00-05:00' },
    });
  });

  it.each([
    [{ proveedor: '' }, 'proveedor'],
    [{ modelo: '' }, 'modelo'],
    [{ modelo: 'con espacio' }, 'modelo'],
    [{ usdPorMTokIn: '' }, 'usdPorMTokIn'],
    [{ usdPorMTokIn: '-1' }, 'usdPorMTokIn'],
    [{ usdPorMTokOut: '1.000,5' }, 'usdPorMTokOut'],
    [{ usdPorMTokOut: '10001' }, 'usdPorMTokOut'],
    [{ usdPorMTokCacheLectura: '0,0000001' }, 'usdPorMTokCacheLectura'],
    [{ usdPorMTokCacheEscritura: 'gratis' }, 'usdPorMTokCacheEscritura'],
    [{ vigenteDesde: '2027-01-01' }, 'vigenteDesde'],
  ])('rechaza %o', (cambio, campo) => {
    const resultado = validarPrecio({ ...BASE, ...cambio });
    expect(Object.keys('errores' in resultado ? resultado.errores : {})).toEqual([campo]);
  });
});

it('nombra cada uso y escribe los precios como en Colombia', () => {
  expect(nombreUso({ tipo: 'RESPALDO', agente: 'ASESOR' })).toMatch(/\(respaldo\)$/);
  expect(nombreUso({ tipo: 'EMBEDDINGS' })).toBe('Búsqueda del catálogo (embeddings)');
  expect(textoPrecio('0.15').replace(/\s/g, ' ')).toBe('US$ 0,15');
  expect(textoPrecio('0.000075').replace(/\s/g, ' ')).toBe('US$ 0,000075');
});

describe('limitesVigencia', () => {
  it('va de ahora a un año adelante, en la hora de Colombia', () => {
    expect(limitesVigencia(new Date('2026-12-13T15:30:00Z'))).toEqual({
      min: '2026-12-13T10:30',
      max: '2027-12-13T10:30',
    });
  });
});

describe('avisosDePrecio', () => {
  const datos: DatosPrecio = {
    proveedor: 'OPENAI',
    modelo: 'gpt-x',
    usdPorMTokIn: 0.15,
    usdPorMTokOut: 0.6,
    usdPorMTokCacheLectura: null,
    usdPorMTokCacheEscritura: null,
  };
  const vigente: PrecioModelo = {
    id: 'p1',
    proveedor: 'OPENAI',
    modelo: 'gpt-x',
    usdPorMTokIn: '0.15',
    usdPorMTokOut: '0.6',
    usdPorMTokCacheLectura: null,
    usdPorMTokCacheEscritura: null,
    vigenteDesde: '2026-12-01T00:00:00.000Z',
    estado: 'VIGENTE',
  };

  it('no avisa un precio normal', () => {
    expect(avisosDePrecio(datos, [vigente])).toEqual([]);
    expect(avisosDePrecio(datos, [])).toEqual([]);
  });

  it('avisa un precio en cero', () => {
    expect(avisosDePrecio({ ...datos, usdPorMTokOut: 0 }, [])).toHaveLength(1);
  });

  it('avisa un salto de 10 veces frente al vigente del mismo modelo', () => {
    const avisos = avisosDePrecio({ ...datos, usdPorMTokIn: 15, usdPorMTokOut: 0.06 }, [vigente]);
    expect(avisos).toHaveLength(2);
    expect(
      avisosDePrecio({ ...datos, usdPorMTokIn: 15 }, [{ ...vigente, modelo: 'otro' }]),
    ).toEqual([]);
    expect(
      avisosDePrecio({ ...datos, usdPorMTokIn: 15 }, [{ ...vigente, estado: 'ANTERIOR' }]),
    ).toEqual([]);
  });
});
