/**
 * Plantillas llenas con datos FICTICIOS, para la prueba de regresión con Excel de verdad
 * (context/12 B17). El usuario abre cada una en Excel de escritorio y la guarda en
 * `pruebas/plantillas-guardadas/`; la prueba exige que el lector saque de ese archivo lo mismo que
 * del que arma el código. No entra en el build (`*.prueba.ts`).
 *
 * Los clientes son filas de `context/data/clientes-ficticios.csv`; los códigos 000-0000-… y las
 * referencias de ejemplo no existen en el catálogo.
 */
import ExcelJS from 'exceljs';
import {
  crearPlantilla,
  PLANTILLA_CLIENTES,
  PLANTILLA_LISTA,
  PLANTILLA_STOCK,
  type Plantilla,
} from './plantillas.js';

/** Llena la hoja de datos de la plantilla con `filas` desde la fila 2, como haría el usuario. */
export async function llenarPlantilla(
  plantilla: Plantilla,
  filas: readonly ExcelJS.CellValue[][],
  combinar: readonly string[] = [],
): Promise<Uint8Array> {
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load((await crearPlantilla(plantilla)) as unknown as ArrayBuffer);
  const hoja = libro.getWorksheet(plantilla.hoja)!;
  filas.forEach((f, i) => {
    hoja.getRow(i + 2).values = f;
  });
  for (const r of combinar) hoja.mergeCells(r);
  return new Uint8Array(await libro.xlsx.writeBuffer());
}

export interface PlantillaLlena {
  plantilla: Plantilla;
  /** Nombre del archivo lleno (el mismo en `pruebas/plantillas-guardadas/`). */
  archivo: string;
  filas: readonly ExcelJS.CellValue[][];
  combinar?: readonly string[];
}

/** Fecha que se escribe en la columna DISPONIBLE DESDE (Excel la guarda como número de serie). */
const fecha = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** "Hoy" fijo para leer el stock: así la fecha de PROXIMAMENTE nunca queda en el pasado. */
export const HOY_PLANTILLAS_LLENAS = '2026-12-11';

export const PLANTILLAS_LLENAS = {
  clientes: {
    plantilla: PLANTILLA_CLIENTES,
    archivo: 'clientes-llena.xlsx',
    filas: [
      [
        'EMPRESA',
        'NIT',
        '999000001',
        '2',
        'ALMACÉN PROFESIONAL',
        'almacen.profesional@example.com',
        2,
      ],
      [
        'PERSONA NATURAL',
        'CC',
        '9990000001',
        null,
        'ANDRÉS MORALES',
        'andres.morales@example.com',
        1,
      ],
      [
        'EMPRESA',
        'NIT',
        '999000002',
        '1',
        'COMERCIAL DEL CARIBE',
        'comercial.del.caribe@example.com',
        1,
      ],
      [
        'PERSONA NATURAL',
        'CC',
        '9990000003',
        null,
        'DANIEL CASTRO',
        'daniel.castro@example.com',
        1,
      ],
      [
        'EMPRESA',
        'NIT',
        '999000008',
        '3',
        'DISEÑO CORPORATIVO',
        'diseno.corporativo@example.com',
        2,
      ],
    ],
  },
  lista: {
    plantilla: PLANTILLA_LISTA,
    archivo: 'lista-precios-llena.xlsx',
    filas: [
      ['SILLAS DE EJEMPLO'], // 2: sección
      ['OPERATIVAS', '000-0000-000001', 'SILLA EJEMPLO', 'SILLA DE EJEMPLO BRAZOS FIJOS', 100000],
      [
        'OPERATIVAS',
        '000-0000-000002',
        'SILLA EJEMPLO ÑANDÚ',
        'SILLA GIRATORIA, BASE "NYLON"',
        1250000,
      ],
      ['KITS', '000-0000-000003', 'KIT-A', 'PARTE A DEL KIT', 50000], // 5: paquete E5:E6
      ['KITS', '000-0000-000004', 'KIT-B', 'PARTE B DEL KIT', null],
      ['ADICIONALES DE EJEMPLO'], // 7: sección
      ['TAPICERÍA', null, 'TAPIZADO EJEMPLO', 'ADICIONAL SIN CÓDIGO', 15000],
    ],
    combinar: ['E5:E6'],
  },
  stock: {
    plantilla: PLANTILLA_STOCK,
    archivo: 'stock-lleno.xlsx',
    filas: [
      ['000-0000-000001', 'SILLA EJEMPLO', 12, 'DISPONIBLE', null, null],
      ['000-0000-000002', 'SILLA EJEMPLO ÑANDÚ', 0, 'AGOTADO', null, 'Nota interna de ejemplo'],
      ['000-0000-000003', 'KIT-A', 0, 'PROXIMAMENTE', fecha('2027-02-01'), null],
      ['000-0000-000004', 'KIT-B', 0, 'PROXIMAMENTE', null, null],
      [null, 'TAPIZADO EJEMPLO', null, 'NO_APLICA', null, null],
    ],
  },
} satisfies Record<string, PlantillaLlena>;

/** Arma el .xlsx lleno, tal como lo genera el código (sin pasar por Excel). */
export function crearPlantillaLlena(llena: PlantillaLlena): Promise<Uint8Array> {
  return llenarPlantilla(llena.plantilla, llena.filas, llena.combinar);
}
