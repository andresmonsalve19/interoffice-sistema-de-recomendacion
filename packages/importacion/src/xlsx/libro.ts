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
): Promise<{ libro: Workbook; limites: LimitesXlsx }> {
  const limites = { ...LIMITES_XLSX, ...opciones.limites };
  // Valida, descomprime con topes y rearma el ZIP: exceljs solo ve las partes revisadas.
  const zip = prepararXlsx(archivo, limites);
  const libro = new ExcelJS.Workbook();
  try {
    await libro.xlsx.load(zip);
  } catch (error) {
    throw new FormatoExcelError('No se pudo leer el archivo de Excel (¿está dañado?).', {
      cause: error,
    });
  }
  return { libro, limites };
}

export function hojasVisibles(libro: Workbook): Worksheet[] {
  return libro.worksheets.filter((h) => h.state === 'visible' || h.state === undefined);
}

/** Para comparar encabezados y textos: sin tildes, en mayúsculas y con espacios simples. */
export const comparable = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();

/**
 * Busca, en las primeras 10 filas, una fila con todos los títulos dados (comparados con
 * `comparable`). Devuelve la fila y la columna de cada título, o null si no está.
 */
export function buscarEncabezado<C extends string>(
  hoja: Worksheet,
  titulos: Record<C, readonly string[]>,
): { filaEncabezado: number; columnas: Record<C, number> } | null {
  const claves = Object.keys(titulos) as C[];
  for (let n = 1; n <= Math.min(10, hoja.rowCount); n++) {
    const columnas: Partial<Record<C, number>> = {};
    hoja.getRow(n).eachCell((celda, c) => {
      const nombre = comparable(textoCelda(celda.value));
      for (const clave of claves) {
        if (titulos[clave].includes(nombre) && columnas[clave] === undefined) columnas[clave] = c;
      }
    });
    if (claves.every((k) => columnas[k] !== undefined)) {
      return { filaEncabezado: n, columnas: columnas as Record<C, number> };
    }
  }
  return null;
}

/**
 * La única hoja visible que tiene el encabezado (las demás, p. ej. INSTRUCCIONES de una plantilla,
 * se ignoran). `descripcion` nombra el encabezado en los mensajes; `crearError` da la clase del
 * error de cada lector.
 */
export function hojaConEncabezado<C extends string>(
  libro: Workbook,
  limites: LimitesXlsx,
  titulos: Record<C, readonly string[]>,
  descripcion: string,
  crearError: (mensaje: string) => FormatoExcelError = (m) => new FormatoExcelError(m),
): { hoja: Worksheet; filaEncabezado: number; columnas: Record<C, number> } {
  const hojas = hojasVisibles(libro).flatMap((hoja) => {
    const encabezado = buscarEncabezado(hoja, titulos);
    return encabezado ? [{ hoja, ...encabezado }] : [];
  });
  if (hojas.length === 0) {
    throw crearError(
      `No se encontró el encabezado ${descripcion} en las primeras 10 filas de ninguna hoja.`,
    );
  }
  if (hojas.length > 1) {
    throw crearError(`Hay ${hojas.length} hojas con el encabezado ${descripcion}; deje solo una.`);
  }
  const encontrada = hojas[0]!;
  if (encontrada.hoja.rowCount > limites.filasMaximas) {
    throw crearError(
      `La hoja tiene ${encontrada.hoja.rowCount} filas; el máximo es ${limites.filasMaximas}.`,
    );
  }
  return encontrada;
}
