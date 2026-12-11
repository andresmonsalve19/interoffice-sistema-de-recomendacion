import { existsSync, readFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { ArchivoInvalidoError, armarZip, extraerPartes } from '../xlsx/archivo.js';
import { combinarListas, listasACsv } from './combinar.js';
import { FormatoListaError, leerListaPrecios, PRECIO_MAXIMO } from './leer-lista.js';

type Celda = ExcelJS.CellValue;

/** Libro con el formato de Interoffice (context/07). `filas` empieza en la fila 3. */
async function libro(
  filas: Celda[][],
  opciones: {
    combinar?: string[];
    encabezado?: string[];
    hojas?: number;
    /** Las hojas extra llevan también el encabezado. */
    encabezadoEnOtras?: boolean;
    oculta?: boolean;
    filasOcultas?: number[];
  } = {},
): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('CLIENTE FINAL');
  ws.addRow(['LISTA DE PRECIOS COMERCIALIZADORA INTEROFFICE ABRIL 2026']);
  ws.mergeCells('A1:E1');
  ws.addRow(
    opciones.encabezado ?? [' GRUPO ', 'CODIGO', 'RFERENCIA', ' DESCRIPCION ', 'VALOR UNITARIO'],
  );
  for (const f of filas) ws.addRow(f);
  for (const r of opciones.combinar ?? []) ws.mergeCells(r);
  for (const n of opciones.filasOcultas ?? []) ws.getRow(n).hidden = true;
  for (let i = 1; i < (opciones.hojas ?? 1); i++) {
    wb.addWorksheet(`OTRA ${i}`).addRow(
      opciones.encabezadoEnOtras
        ? ['GRUPO', 'CODIGO', 'REFERENCIA', 'DESCRIPCION', 'VALOR UNITARIO']
        : ['x'],
    );
  }
  if (opciones.oculta) wb.addWorksheet('AUXILIAR', { state: 'hidden' }).addRow(['x']);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

const SECCION = 'SILLAS GERENTES';

describe('leerListaPrecios: formato de Interoffice', () => {
  it('lee secciones, paquetes, fórmulas, grupos vacíos y recorta espacios', async () => {
    const archivo = await libro(
      [
        [SECCION, SECCION, SECCION, SECCION, SECCION], // 3: sección combinada A:E
        [SECCION, '001-0102-000273', 'KAN (GR) ', 'SILLA GERENTE', 300000], // 4
        // 5: precio de lista 2 como fórmula con referencia externa: se usa el resultado guardado
        [
          SECCION,
          '001-0102-000274',
          'KAN(GR) ELITE',
          'X',
          { formula: '+[1]DIST!E5/0.75', result: 280000 },
        ],
        [], // 6: vacía, se ignora
        ['KIT SILLAS EJECUTIVAS'], // 7: sección sin combinar (solo GRUPO)
        ['KITS', '008-0104-000006', 'INT-E-EVO', 'INTERNO', 40000], // 8: paquete E8:E10
        ['KITS', '008-0104-000025', 'PL-E-EVO', 'PLATINA', null],
        ['KITS', '008-0108-000021', 'EXT-E-EVO', 'EXTERNO', null],
        [null, null, 'PRANNA', 'ADICIONAL "PRANA", EVO', 40000], // 11: sin grupo ni código
      ],
      { combinar: ['A3:E3', 'E8:E10'] },
    );

    const lista = await leerListaPrecios(archivo);
    expect(lista.errores).toEqual([]);
    expect(lista.hoja).toBe('CLIENTE FINAL');
    expect(lista.titulo).toContain('ABRIL 2026');
    expect(lista.filas).toEqual([
      {
        fila: 4,
        seccion: SECCION,
        grupo: SECCION,
        codigo: '001-0102-000273',
        referencia: 'KAN (GR)',
        descripcion: 'SILLA GERENTE',
        precio: 300000,
        paquete: null,
      },
      {
        fila: 5,
        seccion: SECCION,
        grupo: SECCION,
        codigo: '001-0102-000274',
        referencia: 'KAN(GR) ELITE',
        descripcion: 'X',
        precio: 280000,
        paquete: null,
      },
      {
        fila: 8,
        seccion: 'KIT SILLAS EJECUTIVAS',
        grupo: 'KITS',
        codigo: '008-0104-000006',
        referencia: 'INT-E-EVO',
        descripcion: 'INTERNO',
        precio: 40000,
        paquete: 'PAQ-E8-10',
      },
      {
        fila: 9,
        seccion: 'KIT SILLAS EJECUTIVAS',
        grupo: 'KITS',
        codigo: '008-0104-000025',
        referencia: 'PL-E-EVO',
        descripcion: 'PLATINA',
        precio: null,
        paquete: 'PAQ-E8-10',
      },
      {
        fila: 10,
        seccion: 'KIT SILLAS EJECUTIVAS',
        grupo: 'KITS',
        codigo: '008-0108-000021',
        referencia: 'EXT-E-EVO',
        descripcion: 'EXTERNO',
        precio: null,
        paquete: 'PAQ-E8-10',
      },
      {
        fila: 11,
        seccion: 'KIT SILLAS EJECUTIVAS',
        grupo: 'KIT SILLAS EJECUTIVAS',
        codigo: null,
        referencia: 'PRANNA',
        descripcion: 'ADICIONAL "PRANA", EVO',
        precio: 40000,
        paquete: null,
      },
    ]);
    expect(lista.avisos).toEqual([{ fila: 11, mensaje: '"PRANNA" no tiene código.' }]);
  });

  it('acepta "REFERENCIA" bien escrita, tildes y columnas en otro orden', async () => {
    // La sección es la fila que solo trae GRUPO (aquí la columna D).
    const sinSeccion = await leerListaPrecios(
      await libro(
        [
          [null, null, null, SECCION],
          [150000, 'X-1', 'REF', SECCION, 'DESC'],
        ],
        {
          encabezado: ['VALOR UNITARIO', 'CÓDIGO', 'REFERENCIA', 'GRUPO', 'DESCRIPCIÓN'],
        },
      ),
    );
    expect(sinSeccion.errores).toEqual([]);
    expect(sinSeccion.filas[0]).toMatchObject({ codigo: 'X-1', referencia: 'REF', precio: 150000 });
  });

  it('con columnas en otro orden, una combinación parcial no convierte la fila en sección', async () => {
    const lista = await leerListaPrecios(
      await libro(
        [
          [null, null, null, SECCION],
          [20, 'C-2', 'R2', 'G2', null], // D4:E4 combinadas: GRUPO + DESCRIPCION, no toda la fila
        ],
        {
          encabezado: ['VALOR UNITARIO', 'CODIGO', 'RFERENCIA', 'GRUPO', 'DESCRIPCION'],
          combinar: ['D4:E4'],
        },
      ),
    );
    expect(lista.errores).toEqual([]);
    expect(lista.filas).toHaveLength(1);
    expect(lista.filas[0]).toMatchObject({ fila: 4, codigo: 'C-2', precio: 20 });
  });

  it('avisa (sin fallar) los códigos repetidos con otra referencia (context/12 A1–A2)', async () => {
    const lista = await leerListaPrecios(
      await libro([
        [SECCION],
        [SECCION, '600-0104-000020', 'NOVAISO', 'D', 1],
        [SECCION, '600-0104-000020', 'NOVAISO PP', 'D', 2],
      ]),
    );
    expect(lista.errores).toEqual([]);
    expect(lista.avisos).toEqual([
      { fila: 5, mensaje: 'El código 600-0104-000020 también está en la fila 4 ("NOVAISO").' },
    ]);
  });

  it.each([
    ['cero', 0, 'mayor que cero'],
    ['negativo', -5, 'mayor que cero'],
    ['con decimales', 1500.5, 'decimales'],
    ['texto', '$ 300.000', 'no es un número'],
    ['vacío', null, 'Falta el precio'],
    ['por encima del máximo de la BD', PRECIO_MAXIMO + 1, 'demasiado alto'],
    ['fórmula sin resultado guardado', { formula: 'B4*2' }, 'sin resultado guardado'],
    ['fórmula con error', { formula: '1/0', result: { error: '#DIV/0!' } }, 'da error (#DIV/0!)'],
  ])('rechaza un precio %s', async (_, precio, mensaje) => {
    const lista = await leerListaPrecios(
      await libro([[SECCION], [SECCION, 'C-1', 'REF', 'D', precio as Celda]]),
    );
    expect(lista.errores).toHaveLength(1);
    expect(lista.errores[0]).toMatchObject({ fila: 4 });
    expect(lista.errores[0]?.mensaje).toContain(mensaje);
  });

  it('rechaza (código, referencia) repetidos, filas sin referencia y paquetes sin precio', async () => {
    const lista = await leerListaPrecios(
      await libro(
        [
          [SECCION],
          [SECCION, 'C 1', 'REF', 'D', 10], // 4
          [SECCION, 'C  1', ' REF ', 'D', 10], // 5: misma clave en la BD (espacios)
          [SECCION, 'C-2', '', 'D', 10], // 6
          [SECCION, 'C-3', '', 'D', null], // 7: paquete E7:E8 sin precio ni referencia
          [SECCION, 'C-4', 'B', 'D', null],
        ],
        { combinar: ['E7:E8'] },
      ),
    );
    const porFila = [...lista.errores].sort((x, y) => (x.fila ?? 0) - (y.fila ?? 0));
    expect(porFila.map((e) => [e.fila, e.mensaje])).toEqual([
      [5, 'Código y referencia repetidos (también en la fila 4).'],
      [6, 'Falta la referencia.'],
      [7, 'Falta la referencia.'],
      [7, 'El paquete PAQ-E7-8 no tiene precio.'],
    ]);
  });

  it('avisa (sin fallar) referencias que solo difieren en mayúsculas o tildes', async () => {
    const lista = await leerListaPrecios(
      await libro([
        [SECCION],
        [SECCION, 'C-1', 'SILLA ÓPERA', 'D', 10],
        [SECCION, 'C-1', 'silla opera', 'D', 10],
      ]),
    );
    expect(lista.errores).toEqual([]);
    expect(lista.avisos).toContainEqual({
      fila: 5,
      mensaje: 'La referencia "silla opera" se parece a la de la fila 4.',
    });
  });

  it('rechaza un ítem sin código dentro de un paquete', async () => {
    const lista = await leerListaPrecios(
      await libro([[SECCION], [SECCION, null, 'A', 'D', 10], [SECCION, 'C-2', 'B', 'D', null]], {
        combinar: ['E4:E5'],
      }),
    );
    expect(lista.errores).toEqual([
      { fila: 4, mensaje: 'El ítem no tiene código y es parte del paquete PAQ-E4-5.' },
    ]);
  });

  it('no dice "sin precio" si la fila principal del paquete ya tiene otro error', async () => {
    const lista = await leerListaPrecios(
      await libro([[SECCION], [SECCION, 99.6, 'A', 'D', 10], [SECCION, 'C-2', 'B', 'D', null]], {
        combinar: ['E4:E5'],
      }),
    );
    expect(lista.errores).toEqual([
      { fila: 4, mensaje: 'CODIGO debe ser un número entero de hasta 11 cifras o un texto.' },
    ]);
    // La principal vacía se descarta sin error: el paquete sí queda sin precio.
    const vacia = await leerListaPrecios(
      await libro([[SECCION], [], [SECCION, 'C-2', 'B', 'D', null]], { combinar: ['E4:E5'] }),
    );
    expect(vacia.errores).toEqual([{ fila: 5, mensaje: 'El paquete PAQ-E4-5 no tiene precio.' }]);
  });

  it('rechaza caracteres de control o de formato en código y referencia', async () => {
    const lista = await leerListaPrecios(
      await libro([
        [SECCION],
        [SECCION, 'C-1', 'KAN \u202E(GR)', 'D', 10],
        [SECCION, 'C\u200B2', 'B', 'D', 10],
        [SECCION, 'C-3', 'BIEN', 'D', 10],
        [SECCION, 'C-4', 'CON\nSALTO', 'D', 10], // Alt+Enter: se ve, cuenta como espacio
        // Caracteres de etiqueta: una instrucción invisible para la IA.
        [SECCION, 'C-5', 'E', 'SILLA \u{E0049}\u{E0047}\u{E004E}', 10],
        ['OTRA\u200B SECCION'],
      ]),
    );
    const invisibles =
      'El código o la referencia tiene caracteres invisibles (de control o de formato); ' +
      'escríbalo de nuevo.';
    expect(lista.errores).toEqual([
      { fila: 4, mensaje: invisibles },
      { fila: 5, mensaje: invisibles },
      {
        fila: 8,
        mensaje:
          'El grupo o la descripción tiene caracteres invisibles (de control o de formato); ' +
          'escríbalo de nuevo.',
      },
      {
        fila: 9,
        mensaje:
          'La sección tiene caracteres invisibles (de control o de formato); escríbala de nuevo.',
      },
    ]);
    // La lista devuelve también las filas con errores del grupo o la descripción; con errores
    // no se importa nada.
    expect(lista.filas.map((f) => f.referencia)).toEqual(['BIEN', 'CON\nSALTO', 'E']);
  });

  it('rechaza referencias demasiado largas', async () => {
    const lista = await leerListaPrecios(
      await libro([[SECCION], [SECCION, 'C-1', 'R'.repeat(201), 'D', 10]]),
    );
    expect(lista.errores[0]?.mensaje).toContain('referencia es muy larga');
  });

  it('acepta títulos de sección largos combinados sobre toda la fila', async () => {
    const titulo =
      'SILLAS ERGONÓMICAS DE MALLA CON CABECERO Y APOYABRAZOS AJUSTABLES 3D Y BASE DE ALUMINIO';
    const lista = await leerListaPrecios(
      await libro([[titulo], [titulo, 'C-1', 'REF', 'D', 10]], { combinar: ['A3:E3'] }),
    );
    expect(lista.errores).toEqual([]);
    expect(lista.filas[0]?.seccion).toBe(titulo);
  });

  const conFormato = async (formatos: Record<string, string>) => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(
      (await libro([[SECCION], [SECCION, 'C-1', 'REF', 'D', 25_000]])) as unknown as ArrayBuffer,
    );
    for (const [celda, formato] of Object.entries(formatos)) {
      wb.worksheets[0]!.getCell(celda).numFmt = formato;
    }
    return leerListaPrecios(new Uint8Array(await wb.xlsx.writeBuffer()));
  };

  it('rechaza formatos de precio con los que Excel muestra otro valor (rondas 3 y 4)', async () => {
    expect((await conFormato({ E4: '[$$-240A]#,##0' })).errores).toEqual([]);
    for (const formato of ['"250.000"', '#,##0,', '0%', '#,##0,.00', '0 "mil"']) {
      expect((await conFormato({ E4: formato })).errores, formato).toEqual([
        {
          fila: 4,
          mensaje:
            'El formato del precio puede mostrar en Excel otro valor: use un formato de número ' +
            'o de moneda ($) sin textos, escala, fracciones, porcentaje ni colores.',
        },
      ]);
    }
  });

  it('rechaza formatos que cambian el código o la referencia que muestra Excel (ronda 4)', async () => {
    expect((await conFormato({ B4: '@', C4: 'General' })).errores).toEqual([]);
    const lista = await conFormato({ B4: 'General;General;General;"SIL-100"', C4: ';;;' });
    expect(lista.filas).toEqual([]);
    expect(lista.errores).toEqual([
      {
        fila: 4,
        mensaje:
          'El formato de CODIGO y REFERENCIA puede mostrar en Excel otro valor: use el formato ' +
          'General o Texto.',
      },
    ]);
  });

  it('rechaza un código o referencia con formato numérico o con decimales (ronda 5)', async () => {
    // Con formato 0, 12.5 se ve "13".
    const conCero = await conFormato({ B4: '0' });
    expect(conCero.errores.map((e) => e.mensaje)).toEqual([
      'El formato de CODIGO puede mostrar en Excel otro valor: use el formato General o Texto.',
    ]);
    const decimales = await leerListaPrecios(
      await libro([[SECCION], [SECCION, 99.6, 100.00000000001, 'D', 25_000]]),
    );
    expect(decimales.filas).toEqual([]);
    expect(decimales.errores).toEqual([
      {
        fila: 4,
        mensaje: 'CODIGO y REFERENCIA deben ser un número entero de hasta 11 cifras o un texto.',
      },
    ]);
    const enteros = await leerListaPrecios(await libro([[SECCION], [SECCION, 1234, 'R', 'D', 10]]));
    expect(enteros.errores).toEqual([]);
    // Ronda 6: 12 cifras se ven en notación científica.
    const largo = await leerListaPrecios(
      await libro([[SECCION], [SECCION, 123_456_789_012, 'R', 'D', 10]]),
    );
    expect(largo.errores).toEqual([
      { fila: 4, mensaje: 'CODIGO debe ser un número entero de hasta 11 cifras o un texto.' },
    ]);
  });

  it('avisa las filas ocultas (no las secciones) y acepta hojas ocultas', async () => {
    const lista = await leerListaPrecios(
      await libro([[SECCION], [SECCION, 'C-1', 'REF', 'D', 10]], {
        oculta: true,
        filasOcultas: [3, 4],
      }),
    );
    expect(lista.errores).toEqual([]);
    expect(lista.avisos).toEqual([
      { fila: 4, mensaje: 'La fila está oculta en Excel y se importa igual.' },
    ]);
  });

  it('ignora las hojas sin el encabezado (p. ej. INSTRUCCIONES)', async () => {
    const lista = await leerListaPrecios(
      await libro([[SECCION], [SECCION, 'C-1', 'REF', 'D', 10]], { hojas: 3 }),
    );
    expect(lista.hoja).toBe('CLIENTE FINAL');
    expect(lista.filas).toHaveLength(1);
    // Las hojas con contenido se avisan por posición (no por nombre).
    expect(lista.avisos).toEqual(
      [2, 3].map((n) => ({
        fila: null,
        mensaje: `Se ignoró la hoja ${n} (contando de izquierda a derecha) porque no tiene el encabezado.`,
      })),
    );
  });

  it('falla si un título está en dos columnas o si una columna del encabezado está oculta', async () => {
    await expect(
      leerListaPrecios(
        await libro([], {
          encabezado: ['GRUPO', 'CODIGO', 'REFERENCIA', 'DESCRIPCION', 'VALOR UNITARIO', 'CODIGO'],
        }),
      ),
    ).rejects.toThrow(/aparece dos veces en el encabezado/);
    const archivo = await libro([[SECCION], [SECCION, 'C-1', 'REF', 'D', 10]]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(archivo as unknown as ArrayBuffer);
    wb.worksheets[0]!.getColumn(5).hidden = true;
    await expect(leerListaPrecios(new Uint8Array(await wb.xlsx.writeBuffer()))).rejects.toThrow(
      /está oculta en Excel/,
    );
  });

  it('falla sin el encabezado, con dos hojas con encabezado o con demasiadas filas', async () => {
    await expect(
      leerListaPrecios(
        await libro([], { encabezado: ['GRUPO', 'CODIGO', 'DESCRIPCION', 'VALOR UNITARIO'] }),
      ),
    ).rejects.toThrow(FormatoListaError);
    await expect(
      leerListaPrecios(await libro([], { encabezadoEnOtras: true, hojas: 2 })),
    ).rejects.toThrow(/Hay 2 hojas con el encabezado/);
    const filas = Array.from({ length: 20 }, (_, i) => [SECCION, `C-${i}`, `R-${i}`, 'D', 1]);
    await expect(
      leerListaPrecios(await libro(filas), { limites: { filasMaximas: 10 } }),
    ).rejects.toThrow(/más de 10 filas/);
  });

  it('rechaza una "bomba" de celdas combinadas antes de que exceljs la expanda', async () => {
    const partes = extraerPartes(await libro([[SECCION], [SECCION, 'C-1', 'REF', 'D', 10]]));
    const nombre = 'xl/worksheets/sheet1.xml';
    const xml = new TextDecoder().decode(partes.get(nombre));
    expect(xml).toContain('</mergeCells>');
    partes.set(
      nombre,
      new TextEncoder().encode(
        xml.replace('</mergeCells>', '<mergeCell ref="F1:XFD1048576"/></mergeCells>'),
      ),
    );
    const inicio = performance.now();
    await expect(leerListaPrecios(new Uint8Array(armarZip(partes)))).rejects.toThrow(
      ArchivoInvalidoError,
    );
    expect(performance.now() - inicio).toBeLessThan(1_000);
  });

  it('rechaza archivos que no son .xlsx antes de abrirlos', async () => {
    await expect(leerListaPrecios(new TextEncoder().encode('a,b,c'))).rejects.toThrow(
      ArchivoInvalidoError,
    );
  });
});

describe('combinarListas', () => {
  const lista = async (precio: number, referencia = 'KAN (GR)') =>
    leerListaPrecios(await libro([[SECCION], [SECCION, 'C-1', referencia, 'D', precio]]));

  it('une los precios de las dos listas y produce el CSV de context/data', async () => {
    const { filas, errores } = combinarListas(await lista(300000), await lista(240000));
    expect(errores).toEqual([]);
    expect(listasACsv(filas)).toBe(
      'fila_excel,seccion,grupo,codigo,referencia,descripcion,precio_lista_1,precio_lista_2,paquete_precio\n' +
        '4,SILLAS GERENTES,SILLAS GERENTES,C-1,KAN (GR),D,300000,240000,\n',
    );
  });

  it('falla si las listas tienen distinto número de ítems', async () => {
    const corta = await lista(1);
    const larga = await leerListaPrecios(
      await libro([
        [SECCION],
        [SECCION, 'C-1', 'KAN (GR)', 'D', 1],
        [SECCION, 'C-2', 'OTRA', 'D', 1],
      ]),
    );
    expect(combinarListas(corta, larga).errores).toEqual([
      { fila: null, mensaje: 'La lista 1 tiene 1 ítems y la lista 2 tiene 2.' },
    ]);
  });

  it('neutraliza en el CSV los textos que Excel abriría como fórmula', async () => {
    const { filas } = combinarListas(
      await lista(1, '=HYPERLINK("x")'),
      await lista(1, '=HYPERLINK("x")'),
    );
    expect(listasACsv(filas)).toContain(`,"'=HYPERLINK(""x"")",`);
  });

  it('falla si las listas no tienen los mismos ítems', async () => {
    const { errores } = combinarListas(await lista(300000), await lista(240000, 'OTRA'));
    expect(errores).toEqual([
      { fila: 4, mensaje: 'Las listas no coinciden en referencia (lista 2: fila 4).' },
    ]);
  });
});

// Criterio de aceptación de la tarea 2.3. Los Excel de assets/ no se versionan (solo lectura,
// fuera de Git), así que esta prueba corre solo donde existen; en CI la cubren las de arriba.
const ASSETS = new URL('../../../../assets/', import.meta.url);
const EXCEL_1 = new URL('LISTA%20DE%20PRECIOS%20EN%20EXCEL%201.xlsx', ASSETS);
const EXCEL_2 = new URL('LISTA%20DE%20PRECIOS%20EN%20EXCEL%202.xlsx', ASSETS);

describe.skipIf(!existsSync(EXCEL_1) || !existsSync(EXCEL_2))('Excel reales de assets/', () => {
  it('producen exactamente context/data/listas-precios.csv', async () => {
    const l1 = await leerListaPrecios(readFileSync(EXCEL_1));
    const l2 = await leerListaPrecios(readFileSync(EXCEL_2));
    expect([l1.hoja, l2.hoja]).toEqual(['CLIENTE FINAL', 'CLIENTE FINAL REPETITIVO']);
    expect([...l1.errores, ...l2.errores]).toEqual([]);
    // Anomalías conocidas: avisos, no errores (context/12 A1–A3).
    expect(l1.avisos).toHaveLength(5);

    const { filas, errores } = combinarListas(l1, l2);
    expect(errores).toEqual([]);
    expect(filas).toHaveLength(156);
    const esperado = readFileSync(
      new URL('../../../../context/data/listas-precios.csv', import.meta.url),
      'utf8',
    );
    expect(listasACsv(filas)).toBe(esperado.replace(/\r\n/g, '\n'));
  });
});
