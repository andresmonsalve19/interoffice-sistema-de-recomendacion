import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { crearLibroReporte, textoSeguro } from './libro.js';

describe('libro del reporte (ADR-044)', () => {
  it('un texto que parece fórmula se guarda como texto', () => {
    expect(textoSeguro('=HYPERLINK("http://x")')).toBe('\'=HYPERLINK("http://x")');
    expect(textoSeguro('+57 300')).toBe("'+57 300");
    expect(textoSeguro('-1')).toBe("'-1");
    expect(textoSeguro('@SUMA')).toBe("'@SUMA");
    expect(textoSeguro('silla gamer')).toBe('silla gamer');
  });

  it('arma una hoja por tabla con su encabezado y sus filas', async () => {
    const datos = await crearLibroReporte([
      {
        nombre: 'Búsquedas: sin resultado / mes',
        columnas: [{ titulo: 'Texto' }, { titulo: 'Veces', formato: '0' }],
        filas: [
          ['=1+1', 3],
          ['silla gamer', 14],
        ],
      },
    ]);
    const libro = new ExcelJS.Workbook();
    await libro.xlsx.load(datos as unknown as ArrayBuffer);
    const hoja = libro.worksheets[0];
    expect(hoja?.name).toBe('Búsquedas  sin resultado   mes');
    expect(hoja?.getRow(1).values).toEqual([undefined, 'Texto', 'Veces']);
    expect(hoja?.getRow(2).getCell(1).value).toBe("'=1+1");
    expect(hoja?.getRow(3).values).toEqual([undefined, 'silla gamer', 14]);
  });
});
