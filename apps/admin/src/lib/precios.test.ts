import { describe, expect, it } from 'vitest';
import { nombreUso, textoPrecio, validarPrecio, type ValoresPrecio } from './precios';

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
  expect(textoPrecio('0.15').replace(/\s/g, ' ')).toBe('USD 0,15');
  expect(textoPrecio('0.000075').replace(/\s/g, ' ')).toBe('USD 0,000075');
});
