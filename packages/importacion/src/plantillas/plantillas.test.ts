import { readFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { leerClientes } from '../clientes/leer-clientes.js';
import { leerListaPrecios } from '../listas/leer-lista.js';
import { extraerPartes, LIMITES_XLSX, prepararXlsx } from '../xlsx/archivo.js';
import { cruzarStock } from '../stock/cruzar.js';
import { COLUMNAS_STOCK, leerStock } from '../stock/leer-stock.js';
import {
  crearPlantilla,
  PLANTILLA_CLIENTES,
  PLANTILLA_LISTA,
  PLANTILLA_STOCK,
  PLANTILLAS,
  plantillaClientes,
  ULTIMA_FILA_PLANTILLA,
  type Plantilla,
} from './plantillas.js';

async function abrir(archivo: Uint8Array): Promise<ExcelJS.Workbook> {
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(archivo as unknown as ArrayBuffer);
  return libro;
}

/** Llena la hoja de datos de la plantilla con `filas` desde la fila 2, como haría el usuario. */
async function llenar(
  plantilla: Plantilla,
  filas: ExcelJS.CellValue[][],
  combinar: string[] = [],
): Promise<Uint8Array> {
  const libro = await abrir(await crearPlantilla(plantilla));
  const hoja = libro.getWorksheet(plantilla.hoja)!;
  filas.forEach((f, i) => {
    hoja.getRow(i + 2).values = f;
  });
  for (const r of combinar) hoja.mergeCells(r);
  return new Uint8Array(await libro.xlsx.writeBuffer());
}

describe('crearPlantilla', () => {
  it.each(Object.entries(PLANTILLAS))(
    '%s: pasa la revisión del archivo y trae datos + INSTRUCCIONES',
    async (_, plantilla) => {
      const archivo = await crearPlantilla(plantilla);
      expect(() => prepararXlsx(archivo)).not.toThrow();
      const libro = await abrir(archivo);
      expect(libro.worksheets.map((h) => h.name)).toEqual([plantilla.hoja, 'INSTRUCCIONES']);
      const hoja = libro.getWorksheet(plantilla.hoja)!;
      const titulos = plantilla.columnas.map((_, i) => hoja.getRow(1).getCell(i + 1).value);
      expect(titulos).toEqual(plantilla.columnas.map((c) => c.titulo));
      expect(hoja.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
      plantilla.columnas.forEach((c, i) => {
        if (c.texto) expect(hoja.getColumn(i + 1).numFmt, c.titulo).toBe('@');
      });
      // Las validaciones van por rango, con margen bajo el tope de filas del lector.
      expect(ULTIMA_FILA_PLANTILLA).toBeLessThan(LIMITES_XLSX.filasMaximas);
      const xml = new TextDecoder().decode(extraerPartes(archivo).get('xl/worksheets/sheet1.xml'));
      const rangos = [...xml.matchAll(/sqref="([^"]+)"/g)].map((m) => m[1]);
      expect(rangos).toHaveLength(plantilla.columnas.filter((c) => c.validacion).length);
      for (const r of rangos)
        expect(r).toMatch(new RegExp(`^[A-Z]2:[A-Z]${ULTIMA_FILA_PLANTILLA}$`));
      const notas = libro.getWorksheet('INSTRUCCIONES')!.getColumn(1).values.map(String);
      expect(notas).toContain(
        `• Llene hasta la fila ${ULTIMA_FILA_PLANTILLA} (3000 filas de datos); si tiene más, divídalas en varios archivos.`,
      );
    },
  );

  it('la plantilla de clientes ofrece solo las listas que existen', async () => {
    const plantilla = plantillaClientes([1]);
    const libro = await abrir(await crearPlantilla(plantilla));
    expect(libro.getWorksheet('CLIENTES')!.getCell('G2').dataValidation.formulae).toEqual(['"1"']);
    const columna = plantilla.columnas.find((c) => c.titulo === 'LISTA DE PRECIOS')!;
    expect(columna.ayuda).toBe('1 = cliente final (la de defecto).');
    expect(columna.ejemplo).toBe('1');
    expect(() => plantillaClientes([])).toThrow();
    expect(() => plantillaClientes([1, 2.5])).toThrow();
    expect(() => plantillaClientes([1, 1])).toThrow();
    const tres = await abrir(await crearPlantilla(plantillaClientes([1, 2, 3])));
    expect(tres.getWorksheet('CLIENTES')!.getCell('G2').dataValidation.error).toBe(
      'Elija la lista 1, 2 o 3.',
    );
  });

  it('las listas desplegables de clientes son las opciones que acepta el lector', async () => {
    const libro = await abrir(await crearPlantilla(PLANTILLA_CLIENTES));
    const hoja = libro.getWorksheet('CLIENTES')!;
    expect(hoja.getCell('A2').dataValidation).toMatchObject({
      type: 'list',
      formulae: ['"EMPRESA,PERSONA NATURAL"'],
    });
    expect(hoja.getCell(`B${ULTIMA_FILA_PLANTILLA}`).dataValidation.formulae).toEqual([
      '"NIT,CC,CE"',
    ]);
    expect(hoja.getCell('G2').dataValidation.formulae).toEqual(['"1,2"']);
  });
});

describe('plantilla de clientes con el lector', () => {
  it('vacía: no trae filas ni errores', async () => {
    const leidos = await leerClientes(await crearPlantilla(PLANTILLA_CLIENTES));
    expect(leidos).toEqual({ filas: [], errores: [], avisos: [] });
  });

  it('el ejemplo de INSTRUCCIONES es un cliente válido', async () => {
    const ejemplo = PLANTILLA_CLIENTES.columnas.map((c) => c.ejemplo);
    const leidos = await leerClientes(await llenar(PLANTILLA_CLIENTES, [ejemplo]));
    expect(leidos.errores).toEqual([]);
    expect(leidos.filas).toHaveLength(1);
  });

  it('aceptación: los 65 clientes ficticios de context/data salen iguales', async () => {
    const [, ...lineas] = readFileSync(
      new URL('../../../../context/data/clientes-ficticios.csv', import.meta.url),
      'utf8',
    )
      .trim()
      .split(/\r?\n/);
    const csv = lineas.map((l) => l.split(','));
    expect(csv).toHaveLength(65);
    const leidos = await leerClientes(
      await llenar(
        PLANTILLA_CLIENTES,
        csv.map(([tipo, tipoDoc, documento, dv, nombre, correo, lista]) => [
          tipo!.replace('_', ' '),
          tipoDoc!,
          documento!,
          dv!,
          nombre!,
          correo!,
          Number(lista),
        ]),
      ),
    );
    expect(leidos.errores).toEqual([]);
    expect(leidos.avisos).toEqual([]);
    expect(
      leidos.filas.map((f) => [
        f.tipo,
        f.tipoDoc,
        f.documento,
        f.dv === null ? '' : String(f.dv),
        f.nombre,
        f.correo,
        String(f.lista),
      ]),
    ).toEqual(csv.map((c) => c.slice(0, 7)));
  });
});

describe('plantilla de lista con el lector', () => {
  it('vacía: no trae filas ni errores', async () => {
    const lista = await leerListaPrecios(await crearPlantilla(PLANTILLA_LISTA));
    expect(lista.hoja).toBe('LISTA DE PRECIOS');
    expect(lista.filas).toEqual([]);
    expect(lista.errores).toEqual([]);
  });

  it('lee secciones, ítems y paquetes escritos en la plantilla', async () => {
    const ejemplo = PLANTILLA_LISTA.columnas.map((c) => c.ejemplo);
    const lista = await leerListaPrecios(
      await llenar(
        PLANTILLA_LISTA,
        [
          ['SILLAS DE EJEMPLO'], // 2: sección
          [...ejemplo.slice(0, 4), Number(ejemplo[4])], // 3
          ['KITS', '000-0000-000002', 'KIT-A', 'PARTE A', 50000], // 4: paquete E4:E5
          ['KITS', '000-0000-000003', 'KIT-B', 'PARTE B', null],
        ],
        ['E4:E5'],
      ),
    );
    expect(lista.errores).toEqual([]);
    expect(lista.filas.map((f) => [f.fila, f.seccion, f.codigo, f.precio, f.paquete])).toEqual([
      [3, 'SILLAS DE EJEMPLO', '000-0000-000001', 100000, null],
      [4, 'SILLAS DE EJEMPLO', '000-0000-000002', 50000, 'PAQ-E4-5'],
      [5, 'SILLAS DE EJEMPLO', '000-0000-000003', null, 'PAQ-E4-5'],
    ]);
  });
});

describe('plantilla de stock', () => {
  it('usa las columnas de context/09', () => {
    expect(PLANTILLA_STOCK.columnas.map((c) => c.titulo)).toEqual(Object.values(COLUMNAS_STOCK));
  });
});

describe('plantilla de stock con el lector', () => {
  const HOY = '2026-12-11';

  it('vacía: no trae filas ni errores', async () => {
    const leidos = await leerStock(await crearPlantilla(PLANTILLA_STOCK), { hoy: HOY });
    expect(leidos).toEqual({ filas: [], errores: [], avisos: [] });
  });

  it('el ejemplo de INSTRUCCIONES es una fila válida', async () => {
    const ejemplo = PLANTILLA_STOCK.columnas.map((c) => c.ejemplo);
    const leidos = await leerStock(await llenar(PLANTILLA_STOCK, [ejemplo]), { hoy: HOY });
    expect(leidos.errores).toEqual([]);
    expect(leidos.avisos).toEqual([]);
    expect(leidos.filas).toEqual([
      {
        fila: 2,
        codigo: '000-0000-000001',
        referencia: 'SILLA EJEMPLO',
        stock: 0,
        estado: 'PROXIMAMENTE',
        disponibleDesde: '2027-02-01',
        nota: null,
      },
    ]);
  });

  it('aceptación: el stock ficticio de context/data se lee igual y cruza con la lista', async () => {
    const csv = leerCsvSimple('stock-ficticio.csv');
    expect(csv).toHaveLength(156);
    const leidos = await leerStock(
      await llenar(
        PLANTILLA_STOCK,
        csv.map((f) => [
          f['codigo']!,
          f['referencia']!,
          f['stock'] === '' ? null : Number(f['stock']),
          f['estado']!,
          // Como lo escribiría el usuario en la columna de fecha: Excel lo vuelve fecha.
          f['disponible_desde'] ? new Date(`${f['disponible_desde']}T00:00:00Z`) : null,
          f['nota']!,
        ]),
      ),
      { hoy: HOY },
    );
    expect(leidos.errores).toEqual([]);
    expect(leidos.avisos).toEqual([]);
    expect(
      leidos.filas.map((f) => [
        f.codigo ?? '',
        f.referencia,
        f.stock === null ? '' : String(f.stock),
        f.estado,
        f.disponibleDesde ?? '',
        f.nota ?? '',
      ]),
    ).toEqual(
      csv.map((f) => [
        f['codigo'],
        f['referencia'],
        f['stock'],
        f['estado'],
        f['disponible_desde'],
        f['nota'],
      ]),
    );

    const productos = leerCsvSimple('listas-precios.csv').map((f) => ({
      codigo: f['codigo'] || null,
      referencia: f['referencia']!,
    }));
    expect(cruzarStock(leidos.filas, productos)).toEqual({ errores: [], avisos: [] });
  });
});

/** CSV de context/data con comillas dobles (RFC 4180, sin saltos de línea dentro de comillas). */
function leerCsvSimple(archivo: string): Record<string, string>[] {
  const texto = readFileSync(
    new URL(`../../../../context/data/${archivo}`, import.meta.url),
    'utf8',
  );
  const [encabezado, ...lineas] = texto.trim().split(/\r?\n/).map(separarCsv);
  return lineas.map((l) => Object.fromEntries(encabezado!.map((c, i) => [c, l[i] ?? ''])));
}

function separarCsv(linea: string): string[] {
  const campos: string[] = [];
  let campo = '';
  let entreComillas = false;
  for (let i = 0; i < linea.length; i++) {
    const c = linea[i]!;
    if (entreComillas && c === '"' && linea[i + 1] === '"') {
      campo += '"';
      i++;
    } else if (c === '"') {
      entreComillas = !entreComillas;
    } else if (c === ',' && !entreComillas) {
      campos.push(campo);
      campo = '';
    } else {
      campo += c;
    }
  }
  campos.push(campo);
  return campos;
}
