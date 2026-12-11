/**
 * Apertura de un libro ya revisado (`prepararXlsx`) y utilidades comunes a los lectores de listas,
 * clientes y las demás plantillas.
 */
import ExcelJS, { type Workbook, type Worksheet } from 'exceljs';
import { LIMITES_XLSX, prepararXlsx, type LimitesXlsx } from './archivo.js';
import { textoCelda } from './celdas.js';

/** El libro se pudo abrir, pero su contenido no tiene el formato esperado. */
export class FormatoExcelError extends Error {
  override readonly name: string = 'FormatoExcelError';
}

export interface OpcionesLectura {
  /** Para pruebas o casos especiales; por defecto, LIMITES_XLSX. */
  limites?: Partial<LimitesXlsx>;
}

/** Crea el error de formato de cada lector (FormatoListaError, FormatoClientesError…). */
export type CrearError = (mensaje: string, opciones?: ErrorOptions) => FormatoExcelError;
const errorBase: CrearError = (mensaje, opciones) => new FormatoExcelError(mensaje, opciones);

/** Problema de una fila (`fila` es el número de fila del Excel) o del archivo (`fila` null). */
export interface Problema {
  fila: number | null;
  mensaje: string;
}

/**
 * Revisa el archivo (ZIP, partes y topes) y lo abre con exceljs. Lanza ArchivoInvalidoError si el
 * archivo no es aceptable y FormatoExcelError si exceljs no lo puede leer.
 */
export async function abrirLibro(
  archivo: Uint8Array,
  opciones: OpcionesLectura = {},
  crearError: CrearError = errorBase,
): Promise<{ libro: Workbook; limites: LimitesXlsx }> {
  const limites = { ...LIMITES_XLSX, ...opciones.limites };
  // Valida, descomprime con topes y rearma el ZIP: exceljs solo ve las partes revisadas.
  const zip = prepararXlsx(archivo, limites);
  const libro = new ExcelJS.Workbook();
  try {
    await libro.xlsx.load(zip);
  } catch (error) {
    throw crearError('No se pudo leer el archivo de Excel (¿está dañado?).', { cause: error });
  }
  return { libro, limites };
}

export function hojasVisibles(libro: Workbook): Worksheet[] {
  return libro.worksheets.filter((h) => h.state === 'visible' || h.state === undefined);
}

/** Para comparar encabezados y textos: sin tildes, en mayúsculas y con espacios simples. */
export const comparable = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

/**
 * Ningún título de encabezado es tan largo. Las celdas más largas no se comparan: normalizar miles
 * de textos de 32 767 caracteres en cada una de las 10 filas sería lento a propósito.
 */
const LARGO_MAXIMO_TITULO = 64;

interface Encabezado<C extends string> {
  filaEncabezado: number;
  columnas: Record<C, number>;
  /** Un título que aparece en dos columnas de la fila (la segunda se ignoraría en silencio). */
  repetida: C | null;
}

/**
 * Busca, en las primeras 10 filas, una fila con todos los títulos dados (comparados con
 * `comparable`). Devuelve la fila y la columna de cada título (la primera, si se repite), o null.
 */
export function buscarEncabezado<C extends string>(
  hoja: Worksheet,
  titulos: Record<C, readonly string[]>,
): Encabezado<C> | null {
  const claves = Object.keys(titulos) as C[];
  for (let n = 1; n <= Math.min(10, hoja.rowCount); n++) {
    const columnas: Partial<Record<C, number>> = {};
    let repetida: C | null = null;
    hoja.getRow(n).eachCell((celda, c) => {
      const texto = textoCelda(celda.value);
      if (texto.length > LARGO_MAXIMO_TITULO) return;
      const nombre = comparable(texto);
      for (const clave of claves) {
        if (!titulos[clave].includes(nombre)) continue;
        if (columnas[clave] === undefined) columnas[clave] = c;
        else repetida ??= clave;
      }
    });
    if (claves.every((k) => columnas[k] !== undefined)) {
      return { filaEncabezado: n, columnas: columnas as Record<C, number>, repetida };
    }
  }
  return null;
}

/**
 * La única hoja visible que tiene el encabezado. Las demás se ignoran, pero las que tienen
 * contenido (salvo INSTRUCCIONES, la de las plantillas) vuelven como avisos de archivo: así se
 * nota si el encabezado de la hoja buena estaba más abajo de la fila 10 y se tomó otra. Los avisos
 * dicen la posición de la hoja, no su nombre: el nombre lo escribe quien arma el archivo.
 *
 * Falla si un título está en dos columnas o si una columna del encabezado está oculta (lo que se
 * importaría no se vería al revisar el archivo). `descripcion` nombra el encabezado en los mensajes.
 */
export function hojaConEncabezado<C extends string>(
  libro: Workbook,
  limites: LimitesXlsx,
  titulos: Record<C, readonly string[]>,
  descripcion: string,
  crearError: CrearError = errorBase,
): {
  hoja: Worksheet;
  filaEncabezado: number;
  columnas: Record<C, number>;
  avisos: Problema[];
} {
  const hojas: ({ hoja: Worksheet } & Encabezado<C>)[] = [];
  const avisos: Problema[] = [];
  hojasVisibles(libro).forEach((hoja, i) => {
    const encabezado = buscarEncabezado(hoja, titulos);
    if (encabezado) hojas.push({ hoja, ...encabezado });
    else if (hoja.actualRowCount > 0 && comparable(hoja.name) !== 'INSTRUCCIONES') {
      avisos.push({
        fila: null,
        mensaje: `Se ignoró la hoja ${i + 1} (contando de izquierda a derecha) porque no tiene el encabezado.`,
      });
    }
  });
  if (hojas.length === 0) {
    throw crearError(
      `No se encontró el encabezado ${descripcion} en las primeras 10 filas de ninguna hoja.`,
    );
  }
  if (hojas.length > 1) {
    throw crearError(`Hay ${hojas.length} hojas con el encabezado ${descripcion}; deje solo una.`);
  }
  const { hoja, filaEncabezado, columnas, repetida } = hojas[0]!;
  if (repetida) {
    throw crearError(
      `La columna "${titulos[repetida][0]}" aparece dos veces en el encabezado; deje solo una.`,
    );
  }
  for (const clave of Object.keys(columnas) as C[]) {
    if (hoja.getColumn(columnas[clave]).hidden) {
      throw crearError(
        `La columna "${titulos[clave][0]}" está oculta en Excel; muéstrela y revise sus datos.`,
      );
    }
  }
  if (hoja.rowCount > limites.filasMaximas) {
    throw crearError(`La hoja tiene ${hoja.rowCount} filas; el máximo es ${limites.filasMaximas}.`);
  }
  return { hoja, filaEncabezado, columnas, avisos };
}
