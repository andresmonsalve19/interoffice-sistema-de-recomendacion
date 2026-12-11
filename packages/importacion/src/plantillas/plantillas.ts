/**
 * Plantillas de Excel que se descargan desde el admin (tarea 2.4). Cada una tiene:
 *
 * - La hoja de datos, con el encabezado en la fila 1 (fija al desplazarse), anchos, formato de
 *   texto en las columnas de códigos y documentos (para que Excel no quite ceros ni cambie números
 *   largos) y listas desplegables limitadas a las filas que acepta el importador.
 * - La hoja INSTRUCCIONES, con qué escribir en cada columna y un ejemplo **ficticio**. El lector
 *   la ignora porque no tiene el encabezado.
 *
 * Los títulos salen de las mismas constantes que usan los lectores, así que la plantilla y el
 * lector no se pueden desalinear sin que fallen las pruebas.
 */
import ExcelJS, { type DataValidation, type Worksheet } from 'exceljs';
import { COLUMNAS_CLIENTES } from '../clientes/leer-clientes.js';
import { COLUMNAS_LISTA } from '../listas/leer-lista.js';
import { COLUMNAS_STOCK, ESTADOS_STOCK } from '../stock/leer-stock.js';
import { MARCA_INSTRUCCIONES } from '../xlsx/libro.js';

export interface ColumnaPlantilla {
  titulo: string;
  ancho: number;
  /** Formato de texto ('@'): códigos, documentos y DV. */
  texto?: boolean;
  /** Formato de número de Excel (p. ej. '#,##0'). */
  formato?: string;
  /** Validación de Excel para las filas de datos (lista desplegable, entero, etc.). */
  validacion?: DataValidation;
  /** Qué escribir (hoja INSTRUCCIONES). */
  ayuda: string;
  /** Ejemplo ficticio (hoja INSTRUCCIONES). */
  ejemplo: string;
}

export interface Plantilla {
  /** Nombre sugerido del archivo. */
  archivo: string;
  /** Nombre de la hoja de datos. */
  hoja: string;
  titulo: string;
  columnas: readonly ColumnaPlantilla[];
  /** Reglas generales (hoja INSTRUCCIONES). */
  notas: readonly string[];
}

/**
 * Última fila con listas desplegables (3000 filas de datos). Queda por debajo del tope del lector
 * (`LIMITES_XLSX.filasMaximas`) para que insertar filas en Excel, que corre las validaciones hacia
 * abajo, no deje datos válidos en la plantilla y rechazados al importar.
 */
export const ULTIMA_FILA_PLANTILLA = 3001;
const NOTA_FILAS =
  `Llene hasta la fila ${ULTIMA_FILA_PLANTILLA} (${ULTIMA_FILA_PLANTILLA - 1} filas de datos); ` +
  'si tiene más, divídalas en varios archivos.';

const lista = (opciones: readonly string[], error: string): DataValidation => ({
  type: 'list',
  allowBlank: true,
  formulae: [`"${opciones.join(',')}"`],
  showErrorMessage: true,
  errorStyle: 'stop',
  errorTitle: 'Valor no válido',
  error,
});

const entero = (minimo: number, error: string): DataValidation => ({
  type: 'whole',
  operator: 'greaterThanOrEqual',
  allowBlank: true,
  formulae: [minimo],
  showErrorMessage: true,
  errorStyle: 'stop',
  errorTitle: 'Valor no válido',
  error,
});

const EXPLICACION_LISTAS: Record<number, string> = {
  1: '1 = cliente final (la de defecto)',
  2: '2 = cliente repetitivo (pide código por correo)',
};

/**
 * Plantilla de clientes con las listas de precios que existen (por defecto 1 y 2, como el lector:
 * `OpcionesClientes.listas`). La lista desplegable de LISTA DE PRECIOS solo ofrece esas.
 */
export function plantillaClientes(listas: readonly number[] = [1, 2]): Plantilla {
  if (
    listas.length === 0 ||
    new Set(listas).size !== listas.length ||
    !listas.every((l) => Number.isInteger(l) && l > 0 && l < 1000)
  ) {
    throw new Error('Las listas deben ser enteros distintos de 1 a 999.');
  }
  const opciones = listas.map(String);
  return {
    archivo: 'plantilla-clientes.xlsx',
    hoja: 'CLIENTES',
    titulo: 'Plantilla de clientes',
    columnas: [
      {
        titulo: COLUMNAS_CLIENTES.tipo,
        ancho: 18,
        validacion: lista(['EMPRESA', 'PERSONA NATURAL'], 'Elija EMPRESA o PERSONA NATURAL.'),
        ayuda: 'EMPRESA o PERSONA NATURAL.',
        ejemplo: 'EMPRESA',
      },
      {
        titulo: COLUMNAS_CLIENTES.tipoDoc,
        ancho: 20,
        validacion: lista(['NIT', 'CC', 'CE'], 'Elija NIT, CC o CE.'),
        ayuda:
          'NIT, CC (cédula de ciudadanía) o CE (cédula de extranjería). Una empresa va con NIT.',
        ejemplo: 'NIT',
      },
      {
        titulo: COLUMNAS_CLIENTES.documento,
        ancho: 22,
        texto: true,
        ayuda:
          'Solo el número, sin DV (los puntos y espacios se quitan). Para NIT también se acepta ' +
          '"número-DV" si la columna DV está vacía.',
        ejemplo: '999000001',
      },
      {
        titulo: COLUMNAS_CLIENTES.dv,
        ancho: 6,
        texto: true,
        ayuda:
          'Dígito de verificación del NIT (obligatorio para NIT; se comprueba). Vacío para CC y CE.',
        ejemplo: '2',
      },
      {
        titulo: COLUMNAS_CLIENTES.nombre,
        ancho: 40,
        ayuda: 'Nombre de la persona o razón social de la empresa (máximo 200 caracteres).',
        ejemplo: 'EMPRESA DE EJEMPLO S.A.S.',
      },
      {
        titulo: COLUMNAS_CLIENTES.correo,
        ancho: 34,
        ayuda:
          'Correo del cliente. Obligatorio: a este correo llega el código de verificación de la ' +
          'lista 2.',
        ejemplo: 'compras@example.com',
      },
      {
        titulo: COLUMNAS_CLIENTES.lista,
        ancho: 18,
        validacion: lista(
          opciones,
          opciones.length === 1
            ? `Elija la lista ${opciones[0]!}.`
            : `Elija la lista ${opciones.slice(0, -1).join(', ')} o ${opciones.at(-1)!}.`,
        ),
        ayuda: listas.map((l) => EXPLICACION_LISTAS[l] ?? `${l} = lista ${l}`).join(' · ') + '.',
        ejemplo: opciones.at(-1)!,
      },
    ],
    notas: [
      'Un cliente por fila, desde la fila 2. Las filas vacías se ignoran.',
      'No repita el mismo tipo y número de documento: esa fila se rechaza.',
      'Si dos clientes comparten correo, la vista previa lo avisa.',
      'Antes de importar, el admin muestra una vista previa con los errores de cada fila.',
      'Pegue solo valores: las celdas con fórmulas se rechazan.',
    ],
  };
}

export const PLANTILLA_CLIENTES: Plantilla = plantillaClientes();

export const PLANTILLA_LISTA: Plantilla = {
  archivo: 'plantilla-lista-precios.xlsx',
  hoja: 'LISTA DE PRECIOS',
  titulo: 'Plantilla de lista de precios (un archivo por lista)',
  columnas: [
    {
      titulo: COLUMNAS_LISTA.grupo[0],
      ancho: 28,
      ayuda:
        'Grupo del producto. En una fila que solo tiene GRUPO, ese texto es una sección (p. ej. ' +
        'SILLAS GERENTES) y aplica a las filas siguientes.',
      ejemplo: 'SILLAS DE EJEMPLO',
    },
    {
      titulo: COLUMNAS_LISTA.codigo[0],
      ancho: 18,
      texto: true,
      ayuda: 'Código del producto. Puede ir vacío en los adicionales que no lo tienen.',
      ejemplo: '000-0000-000001',
    },
    {
      titulo: COLUMNAS_LISTA.referencia[0],
      ancho: 24,
      ayuda: 'Referencia (obligatoria).',
      ejemplo: 'SILLA EJEMPLO',
    },
    {
      titulo: COLUMNAS_LISTA.descripcion[0],
      ancho: 60,
      ayuda: 'Descripción del producto.',
      ejemplo: 'SILLA DE EJEMPLO BRAZOS FIJOS',
    },
    {
      titulo: COLUMNAS_LISTA.precio[0],
      ancho: 16,
      formato: '#,##0',
      validacion: entero(1, 'El precio debe ser un número entero mayor que cero.'),
      ayuda:
        'Precio en pesos, entero y mayor que cero, antes de IVA. Si varios ítems se venden juntos, ' +
        'combine sus celdas de precio y escriba el precio en la primera.',
      ejemplo: '100000',
    },
  ],
  notas: [
    'Un archivo por lista: al importar, el admin elige si es la lista 1 o la 2.',
    'Antes de los productos de cada sección va una fila con solo el nombre de la sección en GRUPO.',
    'No se evalúan fórmulas: de una celda con fórmula se usa el último valor que guardó Excel.',
  ],
};

export const PLANTILLA_STOCK: Plantilla = {
  archivo: 'plantilla-stock.xlsx',
  hoja: 'STOCK',
  titulo: 'Plantilla de stock',
  columnas: [
    {
      titulo: COLUMNAS_STOCK.codigo,
      ancho: 18,
      texto: true,
      ayuda: 'Código del producto, igual que en la lista de precios.',
      ejemplo: '000-0000-000001',
    },
    {
      titulo: COLUMNAS_STOCK.referencia,
      ancho: 24,
      ayuda: 'Referencia del producto, igual que en la lista (con el código identifica el ítem).',
      ejemplo: 'SILLA EJEMPLO',
    },
    {
      titulo: COLUMNAS_STOCK.stock,
      ancho: 10,
      validacion: entero(0, 'El stock debe ser un número entero, 0 o mayor.'),
      ayuda: 'Unidades disponibles (entero, 0 o mayor). Vacío si el estado es NO_APLICA.',
      ejemplo: '0',
    },
    {
      titulo: COLUMNAS_STOCK.estado,
      ancho: 16,
      validacion: lista(ESTADOS_STOCK, `Elija ${ESTADOS_STOCK.join(', ')}.`),
      ayuda:
        'DISPONIBLE (stock mayor que 0) · AGOTADO (stock 0) · PROXIMAMENTE (llega en la fecha ' +
        'de DISPONIBLE DESDE) · NO_APLICA (no maneja stock, p. ej. adicionales de tapicería).',
      ejemplo: 'PROXIMAMENTE',
    },
    {
      titulo: COLUMNAS_STOCK.disponibleDesde,
      ancho: 18,
      formato: 'yyyy-mm-dd',
      ayuda: 'Fecha (AAAA-MM-DD) en que llega. Solo para PROXIMAMENTE.',
      ejemplo: '2027-02-01',
    },
    {
      titulo: COLUMNAS_STOCK.nota,
      ancho: 40,
      ayuda: 'Nota interna opcional.',
      ejemplo: '',
    },
  ],
  notas: [
    'Un producto por fila, desde la fila 2. Las filas vacías se ignoran.',
    'CODIGO y REFERENCIA deben ser los de la lista de precios: una fila que no corresponde a ' +
      'ningún producto se rechaza. Los adicionales sin código van solo con la referencia.',
    'No repita el mismo producto: esa fila se rechaza.',
    'Pegue solo valores: las celdas con fórmulas se rechazan.',
  ],
};

export const PLANTILLAS = {
  clientes: PLANTILLA_CLIENTES,
  lista: PLANTILLA_LISTA,
  stock: PLANTILLA_STOCK,
} as const;

/** exceljs 4.4 tiene `worksheet.dataValidations`, pero sus tipos no lo declaran. */
interface ConValidaciones {
  dataValidations: { add(rango: string, validacion: DataValidation): void };
}

/** Arma el .xlsx de una plantilla. */
export async function crearPlantilla(plantilla: Plantilla): Promise<Uint8Array> {
  const libro = new ExcelJS.Workbook();
  libro.creator = 'Comercializadora Interoffice';
  const hoja = libro.addWorksheet(plantilla.hoja, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  hoja.columns = plantilla.columnas.map((c) => ({
    header: c.titulo,
    width: c.ancho,
    style: c.texto ? { numFmt: '@' } : c.formato ? { numFmt: c.formato } : {},
  }));
  estiloEncabezado(hoja);
  plantilla.columnas.forEach((c, i) => {
    if (!c.validacion) return;
    const letra = hoja.getColumn(i + 1).letter;
    // Una sola regla por rango (sqref "A2:A3001"): no se repite celda por celda.
    (hoja as unknown as ConValidaciones).dataValidations.add(
      `${letra}2:${letra}${ULTIMA_FILA_PLANTILLA}`,
      c.validacion,
    );
  });

  const ayuda = libro.addWorksheet('INSTRUCCIONES');
  ayuda.columns = [{ width: 26 }, { width: 80 }, { width: 28 }];
  // El lector ignora esta hoja sin aviso solo si conserva la marca y su tamaño.
  ayuda.addRow([`${plantilla.titulo}${MARCA_INSTRUCCIONES}`]).font = {
    bold: true,
    size: 14,
  };
  ayuda.addRow([]);
  for (const nota of [...plantilla.notas, NOTA_FILAS]) ayuda.addRow([`• ${nota}`]);
  ayuda.addRow([]);
  ayuda.addRow(['Columna', 'Qué escribir', 'Ejemplo (ficticio)']).font = { bold: true };
  for (const c of plantilla.columnas) {
    const fila = ayuda.addRow([c.titulo, c.ayuda, c.ejemplo]);
    fila.alignment = { vertical: 'top', wrapText: true };
    fila.getCell(3).numFmt = '@';
  }
  return new Uint8Array(await libro.xlsx.writeBuffer());
}

function estiloEncabezado(hoja: Worksheet): void {
  const encabezado = hoja.getRow(1);
  encabezado.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  encabezado.alignment = { vertical: 'middle' };
  encabezado.eachCell((celda) => {
    celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3A5F' } };
  });
}
