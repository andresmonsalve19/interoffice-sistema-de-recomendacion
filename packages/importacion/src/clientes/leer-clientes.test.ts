import { calcularDvNit } from '@interoffice/shared';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { FormatoExcelError } from '../xlsx/libro.js';
import { COLUMNAS_CLIENTES, leerClientes } from './leer-clientes.js';

type Celda = ExcelJS.CellValue;
const ENCABEZADO = Object.values(COLUMNAS_CLIENTES);

/** Libro con el encabezado de la plantilla en la fila 1; `filas` empieza en la fila 2. */
async function libro(
  filas: Celda[][],
  opciones: { encabezado?: string[]; otraHoja?: Celda[][]; filasOcultas?: number[] } = {},
): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  if (opciones.otraHoja) {
    const otra = wb.addWorksheet('INSTRUCCIONES');
    for (const f of opciones.otraHoja) otra.addRow(f);
  }
  const ws = wb.addWorksheet('CLIENTES');
  ws.addRow(opciones.encabezado ?? ENCABEZADO);
  for (const f of filas) ws.addRow(f);
  for (const n of opciones.filasOcultas ?? []) ws.getRow(n).hidden = true;
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

const NIT = '900123456';
const DV = calcularDvNit(NIT);
const DV_MALO = (DV + 1) % 10;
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
        { otraHoja: [['Instrucciones'], ['TIPO DE CLIENTE', 'EMPRESA o PERSONA NATURAL']] },
      ),
    );
    expect(leidos.errores).toEqual([]);
    expect(leidos.avisos).toEqual([]);
    expect(leidos.hoja).toBe('CLIENTES');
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
        documento: '0012345',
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
        'El número de documento debe tener solo dígitos (de 1 a 15), sin letras.',
      ],
      [
        empresa({ 2: '1234567890123456' }),
        'El número de documento debe tener solo dígitos (de 1 a 15), sin letras.',
      ],
      [
        empresa({ 2: 900123456.5 }),
        'El número de documento debe tener solo dígitos (de 1 a 15), sin letras.',
      ],
      [
        empresa({ 2: -900123456 }),
        'El número de documento debe tener solo dígitos (de 1 a 15), sin letras.',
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
      const texto = JSON.stringify([leidos.errores, leidos.avisos]);
      for (const dato of [NIT, 'compras', 'MUEBLES', '90012345A'])
        expect(texto).not.toContain(dato);
    }
  });

  it('acepta solo las listas que se le indican', async () => {
    const leidos = await leerClientes(await libro([empresa({ 6: 2 })]), { listas: [1] });
    expect(leidos.errores).toEqual([{ fila: 2, mensaje: 'La lista de precios debe ser 1.' }]);
  });

  it('falla sin el encabezado o con dos hojas con encabezado', async () => {
    await expect(
      leerClientes(await libro([empresa()], { encabezado: ENCABEZADO.slice(0, -1) })),
    ).rejects.toThrow(/No se encontró el encabezado de la plantilla de clientes/);
    await expect(
      leerClientes(await libro([empresa()], { otraHoja: [ENCABEZADO] })),
    ).rejects.toThrow(FormatoExcelError);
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
    expect(leidos.filas.map((f) => [f.fila, f.dv])).toEqual([
      [2, DV],
      [3, DV],
      [4, null],
      [5, null],
      [6, null],
    ]);
  });
});
