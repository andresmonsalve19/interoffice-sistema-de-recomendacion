import { describe, expect, it } from 'vitest';
import { idsParaTarjetas, type LlamadaVista, posicionDeReferencia } from './tarjetas.js';

const A = '0190a1b2-0000-7000-8000-00000000000a';
const B = '0190a1b2-0000-7000-8000-00000000000b';
const C = '0190a1b2-0000-7000-8000-00000000000c';

const busqueda = (productos: { id: string; referencia: string }[]): LlamadaVista => ({
  herramienta: 'buscar_productos',
  entrada: {},
  salida: { productos, semantica: true },
});

describe('idsParaTarjetas', () => {
  it('usa los ids de precio_para_cliente cuando el asesor lo llamó', () => {
    const llamadas: LlamadaVista[] = [
      busqueda([{ id: A, referencia: 'TREK' }]),
      { herramienta: 'precio_para_cliente', entrada: { ids: [B, A.toUpperCase(), B] }, salida: [] },
    ];
    expect(idsParaTarjetas(llamadas, 'Le recomiendo la TREK')).toEqual([B, A]);
  });

  it('sin precio_para_cliente, toma los productos buscados que el texto nombra, en su orden', () => {
    const llamadas: LlamadaVista[] = [
      busqueda([
        { id: A, referencia: 'TREK' },
        { id: B, referencia: 'DC-680' },
        { id: C, referencia: 'AMARI' },
      ]),
    ];
    expect(idsParaTarjetas(llamadas, 'La **DC-680** es alta; como alternativa, la TREK.')).toEqual([
      B,
      A,
    ]);
  });

  it('lee también la ficha, el exacto y los productos de repuestos', () => {
    const llamadas: LlamadaVista[] = [
      { herramienta: 'obtener_producto', entrada: { id: A }, salida: { id: A, referencia: 'EVO' } },
      {
        herramienta: 'buscar_productos',
        entrada: {},
        salida: { productos: [], exacto: { id: B, referencia: 'MB2' } },
      },
      {
        herramienta: 'consultar_repuestos',
        entrada: {},
        salida: { productos: [{ id: C, referencia: 'R-50GOMA(CH)' }] },
      },
    ];
    expect(idsParaTarjetas(llamadas, 'EVO con MB2 y las R-50GOMA(CH).')).toEqual([A, B, C]);
  });

  it('no usa herramientas fallidas, ids que no son UUID ni otras herramientas', () => {
    const llamadas: LlamadaVista[] = [
      { ...busqueda([{ id: A, referencia: 'TREK' }]), fallida: true },
      busqueda([{ id: 'no-es-un-id', referencia: 'EVO' }]),
      { herramienta: 'disponibilidad', entrada: {}, salida: { id: C, referencia: 'AMARI' } },
      { herramienta: 'precio_para_cliente', entrada: { ids: [B] }, salida: [], fallida: true },
    ];
    expect(idsParaTarjetas(llamadas, 'TREK, EVO y AMARI')).toEqual([]);
  });

  it('lo nombrado solo dentro de una pregunta no da tarjeta', () => {
    const llamadas = [
      busqueda([
        { id: A, referencia: 'PRANNA' },
        { id: B, referencia: 'MURANO' },
        { id: C, referencia: 'TREK' },
      ]),
    ];
    expect(idsParaTarjetas(llamadas, '¿Lo prefiere en pranna o en murano?')).toEqual([]);
    expect(
      idsParaTarjetas(llamadas, 'Le recomiendo la TREK. ¿La quiere en pranna o en murano?'),
    ).toEqual([C]);
  });

  it('las variantes de una ficha no dan tarjeta', () => {
    const llamadas: LlamadaVista[] = [
      {
        herramienta: 'obtener_producto',
        entrada: { id: A },
        salida: { id: A, referencia: 'EVO', variantes: [{ id: B, referencia: 'EVO B3' }] },
      },
    ];
    expect(idsParaTarjetas(llamadas, 'La EVO; también existe la EVO B3.')).toEqual([A]);
  });

  it('sin productos nombrados no hay tarjetas (una pregunta de la entrevista)', () => {
    const llamadas = [busqueda([{ id: A, referencia: 'TREK' }])];
    expect(idsParaTarjetas(llamadas, '¿Para cuántas horas al día la necesita?')).toEqual([]);
  });
});

describe('posicionDeReferencia', () => {
  it('nombra la referencia solo como palabra completa', () => {
    expect(posicionDeReferencia('la pl-ms', 'MS')).toBe(-1);
    expect(posicionDeReferencia('Le sirve la MS.', 'MS')).toBe(12);
    expect(posicionDeReferencia('trek', 'TREK')).toBe(0);
    expect(posicionDeReferencia('algo', '  ')).toBe(-1);
  });
});
