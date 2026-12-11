import { TipoCliente, TipoDocumento } from '@interoffice/db';
import { calcularDvNit } from '@interoffice/shared';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { armarZip, extraerPartes } from '../xlsx/archivo.js';
import {
  COLUMNAS_CLIENTES,
  FormatoClientesError,
  leerClientes,
  TIPOS_CLIENTE,
  TIPOS_DOCUMENTO,
} from './leer-clientes.js';

type Celda = ExcelJS.CellValue;
const ENCABEZADO = Object.values(COLUMNAS_CLIENTES);

/** Libro con el encabezado de la plantilla en la fila 1; `filas` empieza en la fila 2. */
async function libro(
  filas: Celda[][],
  opciones: {
    encabezado?: string[];
    otraHoja?: Celda[][];
    /** Nombre de la otra hoja (va antes de CLIENTES); por defecto INSTRUCCIONES. */
    nombreOtra?: string;
    filasOcultas?: number[];
    columnasOcultas?: number[];
  } = {},
): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  if (opciones.otraHoja) {
    const otra = wb.addWorksheet(opciones.nombreOtra ?? 'INSTRUCCIONES');
    for (const f of opciones.otraHoja) otra.addRow(f);
  }
  const ws = wb.addWorksheet('CLIENTES');
  ws.addRow(opciones.encabezado ?? ENCABEZADO);
  for (const f of filas) ws.addRow(f);
  for (const n of opciones.filasOcultas ?? []) ws.getRow(n).hidden = true;
  for (const n of opciones.columnasOcultas ?? []) ws.getColumn(n).hidden = true;
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

const NIT = '900123456';
const DV = calcularDvNit(NIT);
const DV_MALO = (DV + 1) % 10;

/** Los mensajes no repiten documento, nombre ni correo (Ley 1581, docs/03 §9). */
function sinDatosPersonales(leidos: { errores: unknown; avisos: unknown }, datos: string[]) {
  const texto = JSON.stringify([leidos.errores, leidos.avisos]);
  for (const dato of datos) expect(texto, dato).not.toContain(dato);
}
const empresa = (cambios: Partial<Record<number, Celda>> = {}): Celda[] =>
  Object.assign(
    ['EMPRESA', 'NIT', NIT, DV, 'MUEBLES DE PRUEBA S.A.S.', 'compras@example.com', 2],
    cambios,
  );

describe('leerClientes: archivos válidos', () => {
  it('lee las filas y normaliza documento, DV, correo, tipo y lista', async () => {
    const leidos = await leerClientes(
      await libro(
        [
          empresa(), // 2
          [
            'persona natural',
            'cc',
            10203040,
            null,
            '  ana   pérez ',
            'MAILTO:Ana@Example.COM',
            '1',
          ], // 3
          [], // 4: vacía, se ignora
          ['PERSONA_NATURAL', 'CE', '0012345', '', 'JOHN DOE', 'john@example.com', 1], // 5
          // 6: NIT con DV en la misma celda y con puntos; DV vacío
          [
            'Empresa',
            'Nit',
            `${Number(NIT) + 1}`.replace(/(\d{3})(?=\d)/g, '$1.') +
              `-${calcularDvNit(String(Number(NIT) + 1))}`,
            null,
            'OTRA',
            'otra@example.com',
            1,
          ],
        ],
        {
          otraHoja: [
            ['Plantilla de clientes · Comercializadora Interoffice'],
            ['TIPO DE CLIENTE', 'EMPRESA o PERSONA NATURAL'],
          ],
        },
      ),
    );
    expect(leidos.errores).toEqual([]);
    expect(leidos.avisos).toEqual([]);
    expect(leidos.filas).toEqual([
      {
        fila: 2,
        tipo: 'EMPRESA',
        tipoDoc: 'NIT',
        documento: NIT,
        dv: DV,
        nombre: 'MUEBLES DE PRUEBA S.A.S.',
        correo: 'compras@example.com',
        lista: 2,
      },
      {
        fila: 3,
        tipo: 'PERSONA_NATURAL',
        tipoDoc: 'CC',
        documento: '10203040',
        dv: null,
        nombre: 'ana pérez',
        correo: 'ana@example.com',
        lista: 1,
      },
      {
        fila: 5,
        tipo: 'PERSONA_NATURAL',
        tipoDoc: 'CE',
        documento: '12345',
        dv: null,
        nombre: 'JOHN DOE',
        correo: 'john@example.com',
        lista: 1,
      },
      {
        fila: 6,
        tipo: 'EMPRESA',
        tipoDoc: 'NIT',
        documento: String(Number(NIT) + 1),
        dv: calcularDvNit(String(Number(NIT) + 1)),
        nombre: 'OTRA',
        correo: 'otra@example.com',
        lista: 1,
      },
    ]);
  });

  it('ubica las columnas por su título, en cualquier orden y debajo de un título', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Hoja1');
    ws.addRow(['CLIENTES INTEROFFICE']);
    ws.addRow([
      'correo',
      'lista de precios',
      'Número de documento',
      'dv',
      'Tipo de documento',
      'Nombre o razon social',
      'tipo de cliente',
    ]);
    ws.addRow(['a@example.com', 1, NIT, DV, 'NIT', 'X', 'EMPRESA']);
    const leidos = await leerClientes(new Uint8Array(await wb.xlsx.writeBuffer()));
    expect(leidos.errores).toEqual([]);
    expect(leidos.filas).toMatchObject([{ fila: 3, documento: NIT, dv: DV, lista: 1 }]);
  });
});

describe('leerClientes: archivos inválidos', () => {
  it('rechaza cada campo inválido con la fila y sin repetir el dato', async () => {
    const casos: [Celda[], string][] = [
      [empresa({ 0: 'DISTRIBUIDOR' }), 'El tipo de cliente debe ser EMPRESA o PERSONA NATURAL.'],
      [empresa({ 1: 'RUT' }), 'El tipo de documento debe ser NIT, CC o CE.'],
      [empresa({ 1: 'CC', 3: null }), 'Una empresa se identifica con NIT.'],
      [empresa({ 2: null }), 'Falta el número de documento.'],
      [
        empresa({ 2: '90012345A' }),
        'El número de documento debe tener de 1 a 15 dígitos, sin letras ni guiones.',
      ],
      [
        empresa({ 2: '1234567890123456' }),
        'El número de documento debe tener de 1 a 15 dígitos, sin letras ni guiones.',
      ],
      [
        empresa({ 2: '000' }),
        'El número de documento debe tener de 1 a 15 dígitos, sin letras ni guiones.',
      ],
      [
        empresa({ 2: 900123456.5 }),
        'El número de documento debe ser un entero positivo, sin decimales.',
      ],
      [
        empresa({ 2: -900123456 }),
        'El número de documento debe ser un entero positivo, sin decimales.',
      ],
      // El DV pegado con guion solo se acepta para NIT.
      [
        ['PERSONA NATURAL', 'CC', '10203040-5', null, 'ANA', 'ana@example.com', 1],
        'El número de documento debe tener de 1 a 15 dígitos, sin letras ni guiones.',
      ],
      [
        empresa({ 1: 'RUT', 2: `${NIT}-${DV}`, 3: null }),
        'El número de documento debe tener de 1 a 15 dígitos, sin letras ni guiones.',
      ],
      [empresa({ 3: null }), 'Falta el DV del NIT.'],
      [empresa({ 3: DV_MALO }), 'El DV no corresponde al NIT: revise el número o el DV.'],
      [empresa({ 3: '12' }), 'El DV debe ser un solo dígito (0 a 9).'],
      [
        empresa({ 2: `${NIT}-${DV}`, 3: DV_MALO }),
        'El DV de la columna DV no coincide con el que trae el número de documento.',
      ],
      [empresa({ 4: '   ' }), 'Falta el nombre o razón social.'],
      [empresa({ 4: 'X'.repeat(201) }), 'El nombre es muy largo (máximo 200 caracteres).'],
      [
        // U+0090 (C1): el XML lo admite, a diferencia de casi todos los C0.
        empresa({ 4: 'MUEBLES\u0090 S.A.S.' }),
        'El nombre tiene caracteres invisibles (de control o de formato); escríbalo de nuevo.',
      ],
      [
        // U+202E invierte el texto que sigue: en el admin se vería otro nombre (revisión 2.4).
        empresa({ 4: 'MUEBLES \u202ES.A.S.' }),
        'El nombre tiene caracteres invisibles (de control o de formato); escríbalo de nuevo.',
      ],
      [
        empresa({ 4: 'X'.repeat(1_001) }),
        'El texto de NOMBRE O RAZÓN SOCIAL es demasiado largo (máximo 1000 caracteres).',
      ],
      [empresa({ 5: 'compras..ventas@example.com' }), 'El correo no es válido.'],
      [empresa({ 5: null }), 'Falta el correo.'],
      [empresa({ 5: 'compras@example' }), 'El correo no es válido.'],
      [empresa({ 5: 'compras @example.com' }), 'El correo no es válido.'],
      [empresa({ 5: 'cómpras@example.com' }), 'El correo no es válido.'],
      [empresa({ 5: `${'a'.repeat(250)}@example.com` }), 'El correo no es válido.'],
      [empresa({ 6: 3 }), 'La lista de precios debe ser 1 o 2.'],
      [empresa({ 6: '0x1' }), 'La lista de precios debe ser 1 o 2.'],
      [empresa({ 6: null }), 'La lista de precios debe ser 1 o 2.'],
    ];
    for (const [fila, mensaje] of casos) {
      const leidos = await leerClientes(await libro([fila]));
      expect(leidos.filas, mensaje).toEqual([]);
      expect(leidos.errores, mensaje).toContainEqual({ fila: 2, mensaje });
      sinDatosPersonales(leidos, [NIT, 'compras', 'MUEBLES', '90012345A', '10203040', 'ANA']);
    }
  });

  it('los tipos son los de los enums de la BD', () => {
    expect([...new Set(Object.values(TIPOS_CLIENTE))].sort()).toEqual(
      Object.values(TipoCliente).sort(),
    );
    expect(Object.values(TIPOS_DOCUMENTO).sort()).toEqual(Object.values(TipoDocumento).sort());
  });

  it('rechaza opciones de listas sin solución y enumera las listas con "o"', async () => {
    const archivo = await libro([empresa({ 6: 4 })]);
    for (const listas of [[], [1, 1], [0], [1.5]]) {
      await expect(leerClientes(archivo, { listas })).rejects.toBeInstanceOf(RangeError);
    }
    const leidos = await leerClientes(archivo, { listas: [1, 2, 3] });
    expect(leidos.errores).toEqual([
      { fila: 2, mensaje: 'La lista de precios debe ser 1, 2 o 3.' },
    ]);
  });

  it('acepta solo las listas que se le indican', async () => {
    const leidos = await leerClientes(await libro([empresa({ 6: 2 })]), { listas: [1] });
    expect(leidos.errores).toEqual([{ fila: 2, mensaje: 'La lista de precios debe ser 1.' }]);
  });

  it('falla sin el encabezado, con dos hojas con encabezado o con demasiadas filas', async () => {
    const sinEncabezado = leerClientes(
      await libro([empresa()], { encabezado: ENCABEZADO.slice(0, -1) }),
    );
    await expect(sinEncabezado).rejects.toThrow(FormatoClientesError);
    await expect(sinEncabezado).rejects.toThrow(
      /No se encontró el encabezado de la plantilla de clientes/,
    );
    await expect(
      leerClientes(await libro([empresa()], { otraHoja: [ENCABEZADO] })),
    ).rejects.toThrow(/Hay 2 hojas con el encabezado/);
    const filas = Array.from({ length: 6 }, (_, i) => empresa({ 2: String(900_000_001 + i) }));
    await expect(
      leerClientes(await libro(filas), { limites: { filasMaximas: 5 } }),
    ).rejects.toThrow(/más de 5 filas/);
  });

  it('falla si un título está en dos columnas o si una columna del encabezado está oculta', async () => {
    await expect(
      leerClientes(await libro([empresa()], { encabezado: [...ENCABEZADO, 'correo'] })),
    ).rejects.toThrow('La columna "CORREO" aparece dos veces en el encabezado; deje solo una.');
    await expect(leerClientes(await libro([empresa()], { columnasOcultas: [3] }))).rejects.toThrow(
      'La columna "NÚMERO DE DOCUMENTO" está oculta en Excel; muéstrela y revise sus datos.',
    );
    // Casi sin ancho también es oculta.
    const angosta = await libro([empresa()]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(angosta as unknown as ArrayBuffer);
    wb.getWorksheet('CLIENTES')!.getColumn(6).width = 0.1;
    await expect(leerClientes(new Uint8Array(await wb.xlsx.writeBuffer()))).rejects.toThrow(
      'La columna "CORREO" está oculta en Excel',
    );
    // Una columna oculta que no es del encabezado no importa.
    const leidos = await leerClientes(await libro([empresa()], { columnasOcultas: [9] }));
    expect(leidos.errores).toEqual([]);
  });

  it('avisa las hojas con contenido que se ignoran, por posición y no por nombre', async () => {
    const leidos = await leerClientes(
      await libro([empresa()], { otraHoja: [['dato suelto']], nombreOtra: 'Ana Pérez 2025' }),
    );
    expect(leidos.avisos).toEqual([
      {
        fila: null,
        mensaje:
          'Se ignoró la hoja 1 (contando de izquierda a derecha) porque no tiene el encabezado.',
      },
    ]);
    expect(leidos.filas).toHaveLength(1);
  });

  it('marca el repetido aunque la fila tenga otros errores', async () => {
    const leidos = await leerClientes(
      await libro([empresa(), empresa({ 5: 'no-es-correo', 6: 9 })]),
    );
    expect(leidos.errores).toEqual([
      { fila: 3, mensaje: 'El correo no es válido.' },
      { fila: 3, mensaje: 'La lista de precios debe ser 1 o 2.' },
      { fila: 3, mensaje: 'El documento está repetido (también en la fila 2).' },
    ]);
  });
});

describe('leerClientes: duplicados y avisos', () => {
  it('marca el documento repetido como error y avisa número y correo compartidos', async () => {
    const leidos = await leerClientes(
      await libro(
        [
          empresa(), // 2
          empresa({ 5: 'otro@example.com' }), // 3: mismo NIT → error
          ['PERSONA NATURAL', 'CC', NIT, null, 'SOCIO', 'socio@example.com', 1], // 4: mismo número, CC
          ['PERSONA NATURAL', 'CC', '123', 7, 'ANA', 'COMPRAS@example.com', 1], // 5: correo de la 2 y DV en CC
          ['PERSONA NATURAL', 'CC', '456', null, 'LUIS', 'luis@example.com', 1], // 6: oculta
        ],
        { filasOcultas: [6] },
      ),
    );
    expect(leidos.errores).toEqual([
      { fila: 3, mensaje: 'El documento está repetido (también en la fila 2).' },
    ]);
    expect(leidos.avisos).toEqual([
      { fila: 4, mensaje: 'El número de documento también está en la fila 2, con otro tipo.' },
      { fila: 5, mensaje: 'El DV solo aplica al NIT; se ignora para CC.' },
      { fila: 5, mensaje: 'El correo también está en la fila 2.' },
      { fila: 6, mensaje: 'La fila está oculta en Excel y se importa igual.' },
    ]);
    sinDatosPersonales(leidos, [NIT, '123', '456', 'SOCIO', 'ANA', 'LUIS', 'example.com']);
    expect(leidos.filas.map((f) => [f.fila, f.dv])).toEqual([
      [2, DV],
      [3, DV],
      [4, null],
      [5, null],
      [6, null],
    ]);
  });
});

describe('leerClientes: formatos de Excel', () => {
  it('lee correos con hipervínculo, también con texto enriquecido', async () => {
    const leidos = await leerClientes(
      await libro([
        empresa({ 5: { text: 'Compras@Example.com', hyperlink: 'mailto:compras@example.com' } }),
        [
          'PERSONA NATURAL',
          'CC',
          '10203040',
          null,
          'ANA',
          {
            // Excel guarda así un correo enlazado con formato; los tipos de exceljs solo dicen string.
            text: {
              richText: [{ text: 'ana@' }, { font: { bold: true }, text: 'example.com' }],
            } as unknown as string,
            hyperlink: 'mailto:ana@example.com',
          },
          1,
        ],
      ]),
    );
    expect(leidos.errores).toEqual([]);
    expect(leidos.filas.map((f) => f.correo)).toEqual(['compras@example.com', 'ana@example.com']);
  });

  it('el mismo documento con ceros a la izquierda o como número es repetido', async () => {
    const persona = (documento: Celda): Celda[] => [
      'PERSONA NATURAL',
      'CC',
      documento,
      null,
      'ANA',
      'ana@example.com',
      1,
    ];
    const leidos = await leerClientes(await libro([persona('00123'), persona(123)]));
    expect(leidos.errores).toEqual([
      { fila: 3, mensaje: 'El documento está repetido (también en la fila 2).' },
    ]);
  });

  it('ignora con aviso cualquier DV de una cédula, p. ej. "N/A"', async () => {
    const leidos = await leerClientes(
      await libro([['PERSONA NATURAL', 'CC', '10203040', 'N/A', 'ANA', 'ana@example.com', 1]]),
    );
    expect(leidos.errores).toEqual([]);
    expect(leidos.avisos).toEqual([
      { fila: 2, mensaje: 'El DV solo aplica al NIT; se ignora para CC.' },
    ]);
    expect(leidos.filas).toMatchObject([{ documento: '10203040', dv: null }]);
  });

  it('acepta un nombre que empieza con "=" como texto (se neutraliza al exportar)', async () => {
    const leidos = await leerClientes(await libro([empresa({ 4: '=MUEBLES S.A.S.' })]));
    expect(leidos.errores).toEqual([]);
    expect(leidos.filas[0]?.nombre).toBe('=MUEBLES S.A.S.');
  });
});

describe('leerClientes: lo que Excel muestra distinto de lo que se importaría', () => {
  it('rechaza fórmulas en cualquier celda, también con hipervínculo (auditoría M-1)', async () => {
    // Excel recalcula al abrir y muestra H2; exceljs devolvía el resultado guardado como texto del
    // vínculo, sin rastro de la fórmula.
    const partes = extraerPartes(
      await libro([
        empresa({ 5: { text: 'compras@example.com', hyperlink: 'mailto:compras@example.com' } }),
      ]),
    );
    const nombre = 'xl/worksheets/sheet1.xml';
    const xml = new TextDecoder().decode(partes.get(nombre));
    const conFormula = xml.replace(
      /<c r="F2"([^>]*?)t="s"([^>]*)>/,
      '<c r="F2"$1t="str"$2><f>H2</f>',
    );
    expect(conFormula).not.toBe(xml);
    partes.set(
      nombre,
      new TextEncoder().encode(
        conFormula.replace(
          /(<c r="F2"[^>]*><f>H2<\/f>)<v>\d+<\/v>/,
          '$1<v>atacante@example.org</v>',
        ),
      ),
    );
    await expect(leerClientes(new Uint8Array(armarZip(partes)))).rejects.toThrow(
      'La celda F2 tiene una fórmula: copie los datos y péguelos como solo valores.',
    );
    await expect(
      leerClientes(
        await libro([
          empresa({ 5: { formula: '"compras@example.com"', result: 'compras@example.com' } }),
        ]),
      ),
    ).rejects.toThrow(/tiene una fórmula/);
  });

  it('rechaza celdas combinadas y formatos que muestran otro valor (rondas 2 y 3)', async () => {
    const otro = (nit: string) => empresa({ 2: nit, 3: calcularDvNit(nit) });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(
      (await libro([
        empresa(),
        otro('900123457'),
        otro('900123458'),
        otro('900123459'),
        otro('900123460'),
      ])) as unknown as ArrayBuffer,
    );
    const ws = wb.getWorksheet('CLIENTES')!;
    ws.mergeCells('E2:F2');
    ws.getCell('F3').numFmt = ';;;';
    // Excel mostraría el correo y el documento del formato, no los de la celda.
    ws.getCell('F4').numFmt = '0;0;0;"ana@cliente.test"';
    ws.getCell('C5').numFmt = '"55667788"';
    ws.getCell('C6').numFmt = '#,##0'; // muestra el mismo número: se acepta
    ws.getCell('F6').numFmt = '@';
    const leidos = await leerClientes(new Uint8Array(await wb.xlsx.writeBuffer()));
    const formato = (columna: string) =>
      `El formato de ${columna} puede mostrar en Excel otro valor: use el formato General o Texto.`;
    expect(leidos.errores).toEqual([
      {
        fila: 2,
        mensaje: 'Hay celdas combinadas en NOMBRE O RAZÓN SOCIAL y CORREO: descombínelas.',
      },
      { fila: 3, mensaje: formato('CORREO') },
      { fila: 4, mensaje: formato('CORREO') },
      { fila: 5, mensaje: formato('NÚMERO DE DOCUMENTO') },
    ]);
    expect(leidos.filas.map((f) => f.fila)).toEqual([6]);
  });

  it('un texto enorme combinado sobre miles de celdas se rechaza rápido (auditoría A1-bis c)', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('CLIENTES');
    ws.addRow(ENCABEZADO);
    ws.getCell('A2').value = 'A '.repeat(16_000);
    ws.mergeCells('A2:G3000');
    // Una combinación vacía (p. ej. debajo de los datos) se ignora.
    ws.mergeCells('A3002:G3002');
    const archivo = new Uint8Array(await wb.xlsx.writeBuffer());
    const inicio = performance.now();
    const leidos = await leerClientes(archivo);
    expect(performance.now() - inicio).toBeLessThan(5_000);
    expect(leidos.filas).toEqual([]);
    expect(leidos.errores).toHaveLength(2_999);
    expect(new Set(leidos.errores.map((e) => e.mensaje))).toEqual(
      new Set([
        'Hay celdas combinadas en TIPO DE CLIENTE, TIPO DE DOCUMENTO, NÚMERO DE DOCUMENTO, DV, ' +
          'NOMBRE O RAZÓN SOCIAL, CORREO y LISTA DE PRECIOS: descombínelas.',
      ]),
    );
  });

  it('el texto demasiado largo se rechaza sin leerlo, también con tramos sin texto', async () => {
    const partes = extraerPartes(
      await libro([
        empresa({ 1: 'N'.repeat(65) }),
        empresa({ 2: '900123457', 3: calcularDvNit('900123457') }),
      ]),
    );
    const nombre = 'xl/worksheets/sheet1.xml';
    const xml = new TextDecoder().decode(partes.get(nombre));
    // Un tramo de texto enriquecido sin <t> (solo formato), como lo puede escribir otra herramienta.
    const tramoSinTexto = xml.replace(
      /<c r="E3"([^>]*?) t="s"([^>]*)><v>\d+<\/v><\/c>/,
      '<c r="E3"$1 t="inlineStr"$2><is><r><rPr><b/></rPr></r><r><t>MUEBLES</t></r></is></c>',
    );
    expect(tramoSinTexto).not.toBe(xml);
    partes.set(nombre, new TextEncoder().encode(tramoSinTexto));
    const leidos = await leerClientes(new Uint8Array(armarZip(partes)));
    expect(leidos.errores).toEqual([
      {
        fila: 2,
        mensaje: 'El texto de TIPO DE DOCUMENTO es demasiado largo (máximo 64 caracteres).',
      },
    ]);
    expect(leidos.filas.map((f) => f.nombre)).toEqual(['MUEBLES']);
  });

  it('avisa una fila sin alto como oculta', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await libro([empresa()])) as unknown as ArrayBuffer);
    wb.getWorksheet('CLIENTES')!.getRow(2).height = 0.5;
    const leidos = await leerClientes(new Uint8Array(await wb.xlsx.writeBuffer()));
    expect(leidos.avisos).toEqual([
      { fila: 2, mensaje: 'La fila está oculta en Excel y se importa igual.' },
    ]);
  });

  it('avisa una hoja INSTRUCCIONES con la marca de la plantilla si creció', async () => {
    const marca = ['Plantilla de clientes · Comercializadora Interoffice'];
    const larga = await leerClientes(
      await libro([empresa()], { otraHoja: [marca, ...Array.from({ length: 30 }, () => ['x'])] }),
    );
    const ancha = await leerClientes(
      await libro([empresa()], { otraHoja: [marca, ['a', 'b', 'c', 'd']] }),
    );
    const intacta = await leerClientes(
      await libro([empresa()], { otraHoja: [marca, ['a', 'b', 'c']] }),
    );
    expect(larga.avisos).toHaveLength(1);
    expect(ancha.avisos).toHaveLength(1);
    expect(intacta.avisos).toEqual([]);
  });

  it('avisa una hoja INSTRUCCIONES que no es la de la plantilla', async () => {
    const leidos = await leerClientes(
      await libro([empresa()], { otraHoja: [ENCABEZADO.slice(0, 3), empresa()] }),
    );
    expect(leidos.avisos.map((a) => a.mensaje)).toEqual([
      'Se ignoró la hoja 1 (contando de izquierda a derecha) porque no tiene el encabezado.',
    ]);
  });
});
