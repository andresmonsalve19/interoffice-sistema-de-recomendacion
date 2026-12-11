import { describe, expect, it } from 'vitest';
import { leerCsv } from './csv.js';

describe('leerCsv', () => {
  it('lee encabezado y filas', () => {
    expect(leerCsv('a,b\n1,2\n3,4\n')).toEqual([
      { a: '1', b: '2' },
      { a: '3', b: '4' },
    ]);
  });

  it('respeta comas, comillas escapadas y saltos de línea entre comillas', () => {
    expect(leerCsv('a,b\n"x, y","di ""hola""\nadiós"\n')).toEqual([
      { a: 'x, y', b: 'di "hola"\nadiós' },
    ]);
  });

  it('acepta CRLF, BOM y celdas vacías', () => {
    expect(leerCsv('\uFEFFa,b,c\r\n1,,3\r\n')).toEqual([{ a: '1', b: '', c: '3' }]);
  });

  it('falla si una fila no tiene las columnas del encabezado', () => {
    expect(() => leerCsv('a,b\n1\n')).toThrow(/fila 2/);
  });

  it('falla con comillas sin cerrar', () => {
    expect(() => leerCsv('a\n"abc\n')).toThrow(/comillas/);
  });
});
