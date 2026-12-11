import { EstadoProducto } from '@interoffice/db';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { cruzarStock, PRODUCTOS_SIN_STOCK_NOMBRADOS } from './cruzar.js';
import {
  COLUMNAS_STOCK,
  ESTADOS_STOCK,
  FormatoStockError,
  hoyEnColombia,
  leerStock,
  type FilaStock,
} from './leer-stock.js';

type Celda = ExcelJS.CellValue;
const HOY = '2026-12-11';

/** Libro con el encabezado de la plantilla en la fila 1; `filas` empieza en la fila 2. */
async function libro(
  filas: Celda[][],
  ajustar?: (hoja: ExcelJS.Worksheet) => void,
): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('STOCK');
  ws.addRow(Object.values(COLUMNAS_STOCK));
  for (const f of filas) ws.addRow(f);
  ajustar?.(ws);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

const leer = async (filas: Celda[][], ajustar?: (hoja: ExcelJS.Worksheet) => void) =>
  leerStock(await libro(filas, ajustar), { hoy: HOY });

const fecha = (texto: string) => new Date(`${texto}T00:00:00Z`);

describe('leerStock: archivos válidos', () => {
  it('lee y normaliza código, estado, stock, fecha y nota', async () => {
    const { filas, errores, avisos } = await leer([
      ['001-0102-000273', 'KAN (GR)', 106, 'DISPONIBLE', null, null], // 2
      [' 600-0104-000020 ', 'NOVAISO', '0', 'agotado', null, ''], // 3: stock como texto
      ['008-0106-000163', 'BR007PP NEGRO', 0, 'Próximamente', fecha('2027-02-01'), null], // 4
      ['008-0106-000164', 'OTRA', 3, 'PROXIMAMENTE', '2027-03-15', '  llega   en  barco '], // 5
      [null, 'PRANNA', null, 'no aplica', null, 'adicional'], // 6: sin código
      [], // 7: vacía, se ignora
      [12345, 'CODIGO NUMERICO', 1, 'DISPONIBLE', null, null], // 8
    ]);
    expect(errores).toEqual([]);
    expect(avisos).toEqual([]);
    expect(filas).toEqual<FilaStock[]>([
      {
        fila: 2,
        codigo: '001-0102-000273',
        referencia: 'KAN (GR)',
        stock: 106,
        estado: 'DISPONIBLE',
        disponibleDesde: null,
        nota: null,
      },
      {
        fila: 3,
        codigo: '600-0104-000020',
        referencia: 'NOVAISO',
        stock: 0,
        estado: 'AGOTADO',
        disponibleDesde: null,
        nota: null,
      },
      {
        fila: 4,
        codigo: '008-0106-000163',
        referencia: 'BR007PP NEGRO',
        stock: 0,
        estado: 'PROXIMAMENTE',
        disponibleDesde: '2027-02-01',
        nota: null,
      },
      {
        fila: 5,
        codigo: '008-0106-000164',
        referencia: 'OTRA',
        stock: 3,
        estado: 'PROXIMAMENTE',
        disponibleDesde: '2027-03-15',
        nota: 'llega en barco',
      },
      {
        fila: 6,
        codigo: null,
        referencia: 'PRANNA',
        stock: null,
        estado: 'NO_APLICA',
        disponibleDesde: null,
        nota: 'adicional',
      },
      {
        fila: 8,
        codigo: '12345',
        referencia: 'CODIGO NUMERICO',
        stock: 1,
        estado: 'DISPONIBLE',
        disponibleDesde: null,
        nota: null,
      },
    ]);
  });

  it('los estados son los del enum EstadoProducto de la BD', () => {
    expect([...ESTADOS_STOCK].sort()).toEqual(Object.values(EstadoProducto).sort());
  });

  it('el mismo código con otra referencia no es repetido (context/12 A1)', async () => {
    const { errores, filas } = await leer([
      ['600-0104-000020', 'NOVAISO', 0, 'AGOTADO'],
      ['600-0104-000020', 'NOVAISO (PP IMPORTADO)', 49, 'DISPONIBLE'],
    ]);
    expect(errores).toEqual([]);
    expect(filas).toHaveLength(2);
  });

  it('hoy en Colombia es UTC−5', () => {
    expect(hoyEnColombia(new Date('2026-12-12T04:59:00Z'))).toBe('2026-12-11');
    expect(hoyEnColombia(new Date('2026-12-12T05:00:00Z'))).toBe('2026-12-12');
  });
});

describe('leerStock: reglas del estado (context/09 y CHECK de la BD)', () => {
  it('rechaza el stock que no cuadra con el estado', async () => {
    const { errores, filas } = await leer([
      ['C-1', 'A', 0, 'DISPONIBLE'], // 2
      ['C-2', 'B', 5, 'AGOTADO'], // 3
      ['C-3', 'C', 4, 'NO_APLICA'], // 4
      ['C-4', 'D', null, 'DISPONIBLE'], // 5
      ['C-5', 'E', null, 'AGOTADO'], // 6
      ['C-6', 'F', null, 'PROXIMAMENTE', fecha('2027-01-01')], // 7
      ['C-7', 'G', 0, 'PROXIMAMENTE', fecha('2027-01-01')], // 8: válida
    ]);
    expect(errores).toEqual([
      {
        fila: 2,
        mensaje: 'Con el estado DISPONIBLE el stock debe ser mayor que 0; si no hay, use AGOTADO.',
      },
      {
        fila: 3,
        mensaje: 'Con el estado AGOTADO el stock debe ser 0; si hay unidades, use DISPONIBLE.',
      },
      { fila: 4, mensaje: 'Con el estado NO_APLICA el stock va vacío.' },
      { fila: 5, mensaje: 'Falta el stock (con DISPONIBLE es obligatorio; puede ser 0).' },
      { fila: 6, mensaje: 'Falta el stock (con AGOTADO es obligatorio; puede ser 0).' },
      { fila: 7, mensaje: 'Falta el stock (con PROXIMAMENTE es obligatorio; puede ser 0).' },
    ]);
    expect(filas.map((f) => f.fila)).toEqual([8]);
  });

  it('rechaza estado, stock y referencia inválidos', async () => {
    const { errores } = await leer([
      ['C-1', 'A', 1, 'VENDIDO'], // 2
      ['C-2', 'B', -1, 'DISPONIBLE'], // 3
      ['C-3', 'C', 2.5, 'DISPONIBLE'], // 4
      ['C-4', 'D', 'diez', 'DISPONIBLE'], // 5
      ['C-5', 'E', 3_000_000_000, 'DISPONIBLE'], // 6
      ['C-6', null, 1, 'DISPONIBLE'], // 7
      ['C-7', 'X'.repeat(201), 1, 'DISPONIBLE'], // 8
      ['C-8', 'H', 1, null], // 9
    ]);
    const stock = 'El stock debe ser un número entero, 0 o mayor.';
    expect(errores).toEqual([
      { fila: 2, mensaje: 'El estado debe ser DISPONIBLE, AGOTADO, PROXIMAMENTE, NO_APLICA.' },
      { fila: 3, mensaje: stock },
      { fila: 4, mensaje: stock },
      { fila: 5, mensaje: stock },
      { fila: 6, mensaje: stock },
      { fila: 7, mensaje: 'Falta la referencia.' },
      { fila: 8, mensaje: 'La referencia es muy larga (máximo 200 caracteres).' },
      { fila: 9, mensaje: 'El estado debe ser DISPONIBLE, AGOTADO, PROXIMAMENTE, NO_APLICA.' },
    ]);
  });

  it('DISPONIBLE DESDE: solo con PROXIMAMENTE, fecha real y sin hora', async () => {
    const invalida = 'DISPONIBLE DESDE debe ser una fecha (AAAA-MM-DD) entre 2000 y 2100.';
    const { errores, avisos, filas } = await leer([
      ['C-1', 'A', 5, 'DISPONIBLE', fecha('2027-02-01')], // 2
      ['C-2', 'B', 0, 'PROXIMAMENTE', '2027-02-30'], // 3
      ['C-3', 'C', 0, 'PROXIMAMENTE', '01/02/2027'], // 4
      ['C-4', 'D', 0, 'PROXIMAMENTE', 46419], // 5: fecha de Excel sin formato
      ['C-5', 'E', 0, 'PROXIMAMENTE', fecha('1999-12-31')], // 6
      ['C-6', 'F', 0, 'PROXIMAMENTE', new Date('2027-02-01T10:30:00Z')], // 7: con hora
      ['C-7', 'G', 0, 'PROXIMAMENTE', fecha('2026-08-01')], // 8: ya pasó → aviso
      ['C-8', 'H', 0, 'PROXIMAMENTE'], // 9: sin fecha → aviso
    ]);
    expect(errores).toEqual([
      { fila: 2, mensaje: 'DISPONIBLE DESDE solo va con el estado PROXIMAMENTE.' },
      { fila: 3, mensaje: invalida },
      { fila: 4, mensaje: invalida },
      { fila: 5, mensaje: invalida },
      { fila: 6, mensaje: invalida },
      { fila: 7, mensaje: invalida },
    ]);
    expect(avisos).toEqual([
      { fila: 8, mensaje: 'La fecha de DISPONIBLE DESDE (2026-08-01) ya pasó.' },
      {
        fila: 9,
        mensaje: 'PROXIMAMENTE sin fecha en DISPONIBLE DESDE: no se podrá decir cuándo llega.',
      },
    ]);
    expect(filas.map((f) => f.fila)).toEqual([8, 9]);
  });

  it('marca el producto repetido con la clave de la BD (espacios colapsados)', async () => {
    const { errores, filas } = await leer([
      ['C-1', 'KAN  (GR)', 1, 'DISPONIBLE'], // 2
      ['C-1', 'KAN (GR)', 2, 'DISPONIBLE'], // 3
      [null, 'PRANNA', null, 'NO_APLICA'], // 4
      ['', 'PRANNA', null, 'NO_APLICA'], // 5
      ['C-2', 'B', 'x', 'DISPONIBLE'], // 6: con error, igual cuenta para repetidos
      ['C-2', 'B', 1, 'DISPONIBLE'], // 7
    ]);
    expect(errores).toEqual([
      { fila: 3, mensaje: 'El producto está repetido (también en la fila 2).' },
      { fila: 5, mensaje: 'El producto está repetido (también en la fila 4).' },
      { fila: 6, mensaje: 'El stock debe ser un número entero, 0 o mayor.' },
      { fila: 7, mensaje: 'El producto está repetido (también en la fila 6).' },
    ]);
    // Las filas sin errores propios vuelven igual; con errores no se importa nada.
    expect(filas.map((f) => f.fila)).toEqual([2, 3, 4, 5, 7]);
  });
});

describe('leerStock: lo que Excel muestra distinto de lo que se importaría', () => {
  it('rechaza fórmulas en cualquier celda', async () => {
    await expect(leer([['C-1', 'A', { formula: '2+3', result: 5 }, 'DISPONIBLE']])).rejects.toThrow(
      /tiene una fórmula/,
    );
  });

  it('rechaza celdas combinadas, formatos que cambian el valor y claves con decimales', async () => {
    const { errores, filas } = await leer(
      [
        ['C-1', 'A', 1, 'DISPONIBLE', null, 'nota'], // 2: E2:F2 combinadas
        ['C-2', 'B', 1, 'DISPONIBLE'], // 3: stock con '0;0;0;"x"'
        ['C-3', 'C', 0, 'PROXIMAMENTE', fecha('2027-02-01')], // 4: fecha solo con el año
        [99.6, 'D', 1, 'DISPONIBLE'], // 5: código con decimales
        ['C-5', 'E', 1, 'DISPONIBLE'], // 6: referencia con formato de número
        ['C-6', 'F', 1000, 'DISPONIBLE'], // 7: #,##0 muestra el mismo número
        ['C-7', 'G', 0, 'PROXIMAMENTE', fecha('2027-02-01')], // 8: dd/mm/yyyy
      ],
      (hoja) => {
        hoja.mergeCells('E2:F2');
        hoja.getCell('C3').numFmt = '0.00';
        hoja.getCell('E4').numFmt = 'yyyy';
        hoja.getCell('B6').numFmt = '0';
        hoja.getCell('C7').numFmt = '#,##0';
        hoja.getCell('E8').numFmt = 'dd/mm/yyyy';
      },
    );
    const formato = (columna: string) =>
      `El formato de ${columna} puede mostrar en Excel otro valor: use el formato General o ` +
      'Texto (y uno de fecha completa en DISPONIBLE DESDE).';
    expect(errores).toEqual([
      { fila: 2, mensaje: 'Hay celdas combinadas en DISPONIBLE DESDE y NOTA: descombínelas.' },
      { fila: 3, mensaje: formato('STOCK') },
      { fila: 4, mensaje: formato('DISPONIBLE DESDE') },
      { fila: 5, mensaje: 'CODIGO debe ser un número entero de hasta 11 cifras o un texto.' },
      { fila: 6, mensaje: formato('REFERENCIA') },
    ]);
    expect(filas.map((f) => f.fila)).toEqual([7, 8]);
  });

  it('avisa la fila oculta y rechaza caracteres invisibles en la nota', async () => {
    const { errores, avisos } = await leer(
      [
        ['C-1', 'A', 1, 'DISPONIBLE'],
        ['C-2', 'B', 1, 'DISPONIBLE', null, 'a\u0090b'], // C1: el XML lo admite
        ['C-3', 'C', 1, 'DISPONIBLE', null, 'a\u200Bb'], // espacio de ancho cero
      ],
      (hoja) => {
        hoja.getRow(2).hidden = true;
      },
    );
    expect(avisos).toEqual([
      { fila: 2, mensaje: 'La fila está oculta en Excel y se importa igual.' },
    ]);
    const invisibles =
      'La nota tiene caracteres invisibles (de control o de formato); escríbala de nuevo.';
    expect(errores).toEqual([
      { fila: 3, mensaje: invisibles },
      { fila: 4, mensaje: invisibles },
    ]);
  });

  it('falla sin el encabezado de la plantilla', async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('STOCK').addRow(['CODIGO', 'REFERENCIA', 'STOCK']);
    const archivo = new Uint8Array(await wb.xlsx.writeBuffer());
    await expect(leerStock(archivo)).rejects.toBeInstanceOf(FormatoStockError);
  });
});

describe('cruzarStock', () => {
  const fila = (n: number, codigo: string | null, referencia: string): FilaStock => ({
    fila: n,
    codigo,
    referencia,
    stock: 1,
    estado: 'DISPONIBLE',
    disponibleDesde: null,
    nota: null,
  });

  it('error por cada fila sin producto y aviso por cada producto sin fila', () => {
    const productos = [
      { codigo: '001-0102-000273', referencia: 'KAN (GR)' },
      { codigo: ' 600-0104-000020', referencia: 'NOVAISO  ' },
      { codigo: null, referencia: 'PRANNA' },
      { codigo: '008-0104-000006', referencia: 'INT-E-EVO' },
    ];
    const resultado = cruzarStock(
      [
        fila(2, '001-0102-000273', 'KAN (GR)'),
        fila(3, '600-0104-000020', 'NOVAISO'), // misma clave tras normalizar
        fila(4, null, 'PRANNA'),
        fila(5, '001-0102-000273', 'KAN GR'), // referencia mal escrita
        fila(6, null, 'MURANO'),
      ],
      productos,
    );
    expect(resultado).toEqual({
      errores: [
        {
          fila: 5,
          mensaje: 'No hay ningún producto con el código 001-0102-000273 y la referencia "KAN GR".',
        },
        { fila: 6, mensaje: 'No hay ningún producto sin código con la referencia "MURANO".' },
      ],
      avisos: [
        {
          fila: null,
          mensaje: 'El producto "INT-E-EVO" (008-0104-000006) no está en el archivo de stock.',
        },
      ],
    });
  });

  it('nombra como mucho PRODUCTOS_SIN_STOCK_NOMBRADOS productos sin fila', () => {
    const productos = Array.from({ length: PRODUCTOS_SIN_STOCK_NOMBRADOS + 5 }, (_, i) => ({
      codigo: `C-${i}`,
      referencia: `R-${i}`,
    }));
    const { avisos } = cruzarStock([], productos);
    expect(avisos).toHaveLength(PRODUCTOS_SIN_STOCK_NOMBRADOS + 1);
    expect(avisos.at(-1)).toEqual({
      fila: null,
      mensaje: 'Y 5 productos más no están en el archivo de stock.',
    });
  });
});
