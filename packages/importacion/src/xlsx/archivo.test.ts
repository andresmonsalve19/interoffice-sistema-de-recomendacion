import { describe, expect, it } from 'vitest';
import { ArchivoInvalidoError, LIMITES_XLSX, validarArchivoXlsx } from './archivo.js';

/** ZIP mínimo sin compresión. `tamanos` permite declarar otro tamaño descomprimido. */
function zip(entradas: Record<string, string>, tamanos: Record<string, number> = {}): Uint8Array {
  const locales: number[] = [];
  const central: number[] = [];
  const u16 = (n: number) => [n & 0xff, (n >>> 8) & 0xff];
  const u32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
  for (const [nombre, contenido] of Object.entries(entradas)) {
    const n = [...new TextEncoder().encode(nombre)];
    const datos = [...new TextEncoder().encode(contenido)];
    const declarado = tamanos[nombre] ?? datos.length;
    const desplazamiento = locales.length;
    locales.push(...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(0), ...u32(0), ...u32(0));
    locales.push(
      ...u32(datos.length),
      ...u32(declarado),
      ...u16(n.length),
      ...u16(0),
      ...n,
      ...datos,
    );
    central.push(
      ...u32(0x02014b50),
      ...u16(20),
      ...u16(20),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(0),
    );
    central.push(...u32(datos.length), ...u32(declarado), ...u16(n.length), ...u16(0), ...u16(0));
    central.push(...u16(0), ...u16(0), ...u32(0), ...u32(desplazamiento), ...n);
  }
  const total = Object.keys(entradas).length;
  const fin = [...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(total), ...u16(total)];
  fin.push(...u32(central.length), ...u32(locales.length), ...u16(0));
  return new Uint8Array([...locales, ...central, ...fin]);
}

const XLSX = { '[Content_Types].xml': '<Types/>', 'xl/workbook.xml': '<workbook/>' };

describe('validarArchivoXlsx', () => {
  it('acepta un libro mínimo', () => {
    expect(() => validarArchivoXlsx(zip(XLSX))).not.toThrow();
  });

  it.each([
    ['vacío', new Uint8Array(), /vacío/],
    ['que no es ZIP (CSV)', new TextEncoder().encode('a,b\n1,2'), /No es un archivo .xlsx/],
    ['ZIP sin libro de Excel', zip({ 'hola.txt': 'x' }), /no es un libro/],
    ['con macros', zip({ ...XLSX, 'xl/vbaProject.bin': 'x' }), /macros/],
    ['con ActiveX', zip({ ...XLSX, 'xl/activeX/activeX1.xml': 'x' }), /ActiveX/],
    ['ZIP truncado', zip(XLSX).slice(0, 60), /dañado/],
  ])('rechaza un archivo %s', (_, archivo, mensaje) => {
    expect(() => validarArchivoXlsx(archivo)).toThrow(ArchivoInvalidoError);
    expect(() => validarArchivoXlsx(archivo)).toThrow(mensaje);
  });

  it('rechaza archivos de más de 10 MB', () => {
    const grande = new Uint8Array(LIMITES_XLSX.bytesMaximos + 1);
    expect(() => validarArchivoXlsx(grande)).toThrow(/10 MB/);
  });

  it('rechaza una "bomba" que declara demasiado contenido descomprimido', () => {
    const bomba = zip(
      { ...XLSX, 'xl/worksheets/sheet1.xml': 'x' },
      { 'xl/worksheets/sheet1.xml': 0xfffffff0 },
    );
    expect(() => validarArchivoXlsx(bomba)).toThrow(/demasiado grande/);
  });

  it('rechaza demasiadas entradas', () => {
    expect(() => validarArchivoXlsx(zip(XLSX), { ...LIMITES_XLSX, entradasMaximas: 1 })).toThrow(
      /demasiadas partes/,
    );
  });
});
