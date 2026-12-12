import { EstadoProducto } from '@interoffice/db';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { armarZip, extraerPartes } from '../xlsx/archivo.js';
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
  // Como la plantilla: sin esto, exceljs pone a las fechas el formato integrado 14.
  ws.getColumn(5).numFmt = 'yyyy-mm-dd';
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
      { fila: 5, mensaje: 'Falta el stock: con DISPONIBLE debe ser mayor que 0.' },
      { fila: 6, mensaje: 'Falta el stock: con AGOTADO debe ser 0.' },
      { fila: 7, mensaje: 'Falta el stock: con PROXIMAMENTE debe ser 0 o mayor.' },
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
      { fila: 2, mensaje: 'El estado debe ser DISPONIBLE, AGOTADO, PROXIMAMENTE o NO_APLICA.' },
      { fila: 3, mensaje: stock },
      { fila: 4, mensaje: stock },
      { fila: 5, mensaje: stock },
      { fila: 6, mensaje: stock },
      { fila: 7, mensaje: 'Falta la referencia.' },
      { fila: 8, mensaje: 'La referencia es muy larga (máximo 200 caracteres).' },
      { fila: 9, mensaje: 'El estado debe ser DISPONIBLE, AGOTADO, PROXIMAMENTE o NO_APLICA.' },
    ]);
  });

  const conOtroEstado = (estado: string) =>
    `DISPONIBLE DESDE es para PROXIMAMENTE: con ${estado} la fecha se importa, pero el ` +
    'asesor no la usa. Bórrela en el admin si sobra.';

  it('DISPONIBLE DESDE: fecha real y sin hora; con otro estado o sin ella, aviso', async () => {
    const invalida = 'DISPONIBLE DESDE debe ser una fecha (AAAA-MM-DD) entre 2000 y 2100.';
    const { errores, avisos, filas } = await leer(
      [
        ['C-1', 'A', 5, 'DISPONIBLE', fecha('2027-02-01')], // 2: aviso (context/12 B18)
        ['C-2', 'B', 0, 'PROXIMAMENTE', '2027-02-30'], // 3
        ['C-3', 'C', 0, 'PROXIMAMENTE', '01/02/2027'], // 4
        ['C-4', 'D', 0, 'PROXIMAMENTE', 46419], // 5: fecha de Excel sin formato
        ['C-5', 'E', 0, 'PROXIMAMENTE', fecha('1999-12-31')], // 6
        ['C-6', 'F', 0, 'PROXIMAMENTE', new Date('2027-02-01T10:30:00Z')], // 7: con hora
        ['C-7', 'G', 0, 'PROXIMAMENTE', fecha('2026-08-01')], // 8: ya pasó → aviso
        ['C-8', 'H', 0, 'PROXIMAMENTE'], // 9: sin fecha → aviso
      ],
      (hoja) => {
        hoja.getCell('E5').numFmt = 'General';
      },
    );
    expect(errores).toEqual([
      { fila: 3, mensaje: invalida },
      { fila: 4, mensaje: invalida },
      { fila: 5, mensaje: invalida },
      { fila: 6, mensaje: invalida },
      { fila: 7, mensaje: invalida },
    ]);
    expect(avisos).toEqual([
      { fila: 2, mensaje: conOtroEstado('DISPONIBLE') },
      { fila: 8, mensaje: 'La fecha de DISPONIBLE DESDE (2026-08-01) ya pasó.' },
      {
        fila: 9,
        mensaje:
          'PROXIMAMENTE sin fecha en DISPONIBLE DESDE: el asesor no dirá cuándo llega. ' +
          'Puede ponerla en el admin.',
      },
    ]);
    expect(filas.map((f) => f.fila)).toEqual([2, 8, 9]);
    expect(filas[0]?.disponibleDesde).toBe('2027-02-01');
  });

  it('DISPONIBLE DESDE con AGOTADO o NO_APLICA se importa con un aviso (context/12 B18)', async () => {
    const { errores, avisos, filas } = await leer([
      ['C-1', 'A', 0, 'AGOTADO', fecha('2027-02-01')],
      [null, 'PRANNA', null, 'NO_APLICA', '2027-02-01'],
    ]);
    expect(errores).toEqual([]);
    expect(avisos).toEqual([
      { fila: 2, mensaje: conOtroEstado('AGOTADO') },
      { fila: 3, mensaje: conOtroEstado('NO_APLICA') },
    ]);
    expect(filas.map((f) => f.disponibleDesde)).toEqual(['2027-02-01', '2027-02-01']);
  });

  it('acepta los formatos de fecha de "Formato de celdas" y avisa la fecha corta regional', async () => {
    const { errores, avisos, filas } = await leer(
      [
        ['C-1', 'A', 0, 'PROXIMAMENTE', fecha('2027-02-01')], // 2: dd/mm/yyyy;@
        ['C-2', 'B', 0, 'PROXIMAMENTE', fecha('2027-02-01')], // 3: [$-240A]dd/mm/yyyy
        ['C-3', 'C', 0, 'PROXIMAMENTE', fecha('2027-02-01')], // 4: integrado 14
        ['C-4', 'D', 0, 'PROXIMAMENTE', '2027-03-01'], // 5: texto con el 14: se ve igual
        ['C-5', 'E', 0, 'AGOTADO', fecha('2027-02-01')], // 6: integrado 14 con otro estado
      ],
      (hoja) => {
        hoja.getCell('E2').numFmt = 'dd/mm/yyyy;@';
        hoja.getCell('E3').numFmt = '[$-240A]dd/mm/yyyy';
        hoja.getCell('E4').numFmt = 'mm-dd-yy';
        hoja.getCell('E5').numFmt = 'mm-dd-yy';
        hoja.getCell('E6').numFmt = 'mm-dd-yy';
      },
    );
    const fechaCorta =
      'DISPONIBLE DESDE usa la fecha corta del equipo (en Excel en inglés se ve mes/día): ' +
      'se importa 2027-02-01. Mejor use el formato AAAA-MM-DD de la plantilla.';
    expect(errores).toEqual([]);
    expect(filas.map((f) => f.disponibleDesde)).toEqual([
      '2027-02-01',
      '2027-02-01',
      '2027-02-01',
      '2027-03-01',
      '2027-02-01',
    ]);
    expect(avisos).toEqual([
      { fila: 4, mensaje: fechaCorta },
      { fila: 6, mensaje: fechaCorta },
      { fila: 6, mensaje: conOtroEstado('AGOTADO') },
    ]);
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
        ['C-4', 'D', 1, 'DISPONIBLE', null, 'a\uFE0Fb'], // selector de variación
        ['C-5', 'E', 1, 'DISPONIBLE', null, 'a\u3164b'], // relleno Hangul
        ['C-6', 'F', 1, 'DISPONIBLE', null, 'a\u2800b'], // braille en blanco
        ['C-7', 'G', 1, 'DISPONIBLE', null, 'a\uE000b'], // uso privado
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
      { fila: 5, mensaje: invisibles },
      { fila: 6, mensaje: invisibles },
      { fila: 7, mensaje: invisibles },
      { fila: 8, mensaje: invisibles },
    ]);
  });

  it('rechaza errores de Excel, tipos de dato que no van y una fecha con hora en un vínculo', async () => {
    const { errores, filas } = await leer([
      [{ error: '#N/A' }, 'PRANNA', null, 'NO_APLICA'], // 2: se leía como "sin código"
      ['C-2', 'B', 1, 'DISPONIBLE', null, fecha('2027-01-01')], // 3: nota con fecha
      ['C-3', 'C', 1, true], // 4: estado lógico
      ['C-4', 'D', 1, 'DISPONIBLE', null, 1234.5], // 5: nota numérica
      // 6: fecha con hora dentro de un hipervínculo (antes se truncaba sin error)
      [
        'C-5',
        'E',
        0,
        'PROXIMAMENTE',
        // Los tipos de exceljs dicen que `text` es texto, pero al leer envuelve también fechas.
        {
          text: new Date('2027-02-01T18:00:00Z'),
          hyperlink: 'https://example.com',
        } as unknown as ExcelJS.CellHyperlinkValue,
      ],
    ]);
    const tipo = (columna: string) =>
      `${columna} tiene un tipo de dato que no corresponde (una fecha, VERDADERO/FALSO o un ` +
      'número donde va texto).';
    expect(errores).toEqual([
      { fila: 2, mensaje: 'Hay un error de Excel (#N/A, #REF!…) en CODIGO: corríjalo.' },
      { fila: 3, mensaje: tipo('NOTA') },
      { fila: 4, mensaje: tipo('ESTADO') },
      { fila: 5, mensaje: tipo('NOTA') },
      { fila: 6, mensaje: 'DISPONIBLE DESDE debe ser una fecha (AAAA-MM-DD) entre 2000 y 2100.' },
    ]);
    expect(filas).toEqual([]);
  });

  it('rechaza caracteres de control o de formato en código y referencia (auditoría 2.5)', async () => {
    const archivo = await libro([
      ['C-1', 'KAN', 1, 'DISPONIBLE'],
      ['C-2', 'X\u202EY', 1, 'DISPONIBLE'],
    ]);
    // Un ESC como lo escribiría un archivo hostil: _x001B_ en los textos compartidos.
    const partes = extraerPartes(archivo);
    const nombre = 'xl/sharedStrings.xml';
    const xml = new TextDecoder().decode(partes.get(nombre));
    partes.set(nombre, new TextEncoder().encode(xml.replace('<t>KAN</t>', '<t>KAN_x001B_[2K</t>')));
    const { errores } = await leerStock(new Uint8Array(armarZip(partes)), { hoy: HOY });
    const invisibles =
      'El código o la referencia tiene caracteres invisibles (de control o de formato); ' +
      'escríbalo de nuevo.';
    expect(errores).toEqual([
      { fila: 2, mensaje: invisibles },
      { fila: 3, mensaje: invisibles },
    ]);
  });

  it('rechaza el sistema de fechas 1904, también escondido en un <ext> (auditoría 2.5)', async () => {
    const partes = extraerPartes(
      await libro([['C-1', 'A', 0, 'PROXIMAMENTE', fecha('2027-02-01')]]),
    );
    const nombre = 'xl/workbook.xml';
    const xml = new TextDecoder().decode(partes.get(nombre));
    expect(xml).toMatch(/<workbookPr[^>]*\/>/);
    const con = (cambio: (x: string) => string) => {
      const copia = new Map(partes);
      copia.set(nombre, new TextEncoder().encode(cambio(xml)));
      return leerStock(new Uint8Array(armarZip(copia)), { hoy: HOY });
    };
    // Excel lee "true" como 1904 y exceljs no: se veía 2031 y se importaba 2027.
    await expect(
      con((x) => x.replace(/<workbookPr([^>]*?)\s*\/>/, '<workbookPr$1 date1904="true"/>')),
    ).rejects.toThrow('El libro usa el sistema de fechas de 1904');
    // exceljs toma el último <workbookPr>, aunque esté dentro de un <ext> que Excel ignora.
    await expect(
      con((x) =>
        x.replace(
          '</workbook>',
          '<extLst><ext uri="{00000000-0000-0000-0000-000000000000}">' +
            '<workbookPr date1904="1"/></ext></extLst></workbook>',
        ),
      ),
    ).rejects.toThrow(/dañado|no es válido/);
    // date1904="0" es el sistema de siempre.
    const normal = await con((x) =>
      x.replace(/<workbookPr([^>]*?)\s*\/>/, '<workbookPr$1 date1904="0"/>'),
    );
    expect(normal.filas[0]?.disponibleDesde).toBe('2027-02-01');
  });

  it('rechaza un formato propio "mm-dd-yy", que exceljs confunde con el integrado 14', async () => {
    const partes = extraerPartes(
      await libro([['C-1', 'A', 0, 'PROXIMAMENTE', fecha('2027-02-01')]]),
    );
    const nombre = 'xl/styles.xml';
    const xml = new TextDecoder().decode(partes.get(nombre));
    expect(xml).toContain('formatCode="yyyy-mm-dd"');
    // También con barras, que exceljs quita (verificación de la auditoría).
    for (const codigo of ['mm-dd-yy', 'mm\\-dd\\-yy', 'MM\\-dd-yy']) {
      const copia = new Map(partes);
      copia.set(
        nombre,
        new TextEncoder().encode(xml.replace('formatCode="yyyy-mm-dd"', `formatCode="${codigo}"`)),
      );
      await expect(
        leerStock(new Uint8Array(armarZip(copia)), { hoy: HOY }),
        codigo,
      ).rejects.toThrow(/dañado|no es válido/);
    }
  });

  it('el prefijo de idioma de la fecha va por lista cerrada (sin cambio de calendario)', async () => {
    const formatos = [
      '[$-240A]dd/mm/yyyy;@', // 2: aceptado
      '[$-409]yyyy-mm-dd', // 3: aceptado
      '[$-1070000]yyyy-mm-dd', // 4: año budista
      '[$-1060401]yyyy/mm/dd', // 5: hijri
      '[$-F400]yyyy-mm-dd', // 6: hora del sistema
      '[$-F800]dd/mm/yyyy', // 7: fecha larga del sistema
    ];
    const { errores, filas } = await leer(
      formatos.map((_, i) => [`C-${i}`, `R-${i}`, 0, 'PROXIMAMENTE', fecha('2027-02-01')]),
      (hoja) => formatos.forEach((f, i) => (hoja.getCell(`E${i + 2}`).numFmt = f)),
    );
    expect(filas.map((f) => f.fila)).toEqual([2, 3]);
    expect(errores.map((e) => e.fila)).toEqual([4, 5, 6, 7]);
  });

  it('rechaza una fecha de hoy mal escrita', async () => {
    for (const hoy of ['2026-1-5', '2026-13-45', '2027-02-30']) {
      await expect(leerStock(await libro([]), { hoy })).rejects.toBeInstanceOf(RangeError);
    }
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
      { codigo: '008-0104-000006', referencia: 'INT-E-EVO' }, // repetido: un solo aviso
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
          mensaje:
            'No hay ningún producto con el código "001-0102-000273" y la referencia "KAN GR".',
        },
        { fila: 6, mensaje: 'No hay ningún producto sin código con la referencia "MURANO".' },
      ],
      avisos: [
        {
          fila: null,
          mensaje: 'El producto "INT-E-EVO" ("008-0104-000006") no está en el archivo de stock.',
        },
      ],
    });
  });

  it('cita la referencia con comillas escapadas', () => {
    const { errores } = cruzarStock([fila(2, null, 'SILLA "X"')], []);
    expect(errores[0]?.mensaje).toBe(
      'No hay ningún producto sin código con la referencia "SILLA \\"X\\"".',
    );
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
