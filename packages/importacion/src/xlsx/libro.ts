/**
 * Apertura de un libro ya revisado (`prepararXlsx`) y utilidades comunes a los lectores de listas,
 * clientes y las demás plantillas.
 */
import ExcelJS, { type Row, type Workbook, type Worksheet } from 'exceljs';
import { LIMITES_XLSX, prepararXlsx, type LimitesXlsx, type RevisionXlsx } from './archivo.js';
import { largoCelda, textoCelda } from './celdas.js';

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

/** Cómo abre el libro cada lector. */
export interface Apertura extends RevisionXlsx {
  crearError?: CrearError;
}

/**
 * Revisa el archivo (ZIP, partes y topes) y lo abre con exceljs. Lanza ArchivoInvalidoError si el
 * archivo no es aceptable y el error de formato del lector si exceljs no lo puede leer.
 */
export async function abrirLibro(
  archivo: Uint8Array,
  opciones: OpcionesLectura = {},
  { crearError = errorBase, ...revision }: Apertura = {},
): Promise<{ libro: Workbook; limites: LimitesXlsx }> {
  const limites = { ...LIMITES_XLSX, ...opciones.limites };
  // Valida, descomprime con topes y rearma el ZIP: exceljs solo ve las partes revisadas.
  const zip = prepararXlsx(archivo, limites, revision);
  const libro = new ExcelJS.Workbook();
  try {
    await libro.xlsx.load(zip);
  } catch (error) {
    throw crearError('No se pudo leer el archivo de Excel (¿está dañado?).', { cause: error });
  }
  return { libro, limites };
}

/** Oculta en Excel: marcada así o con un alto menor que 1 punto. */
export function filaOculta(fila: Row): boolean {
  return fila.hidden || (fila.height !== undefined && fila.height < 1);
}

/**
 * Primera columna cuyo texto pasa su tope, medido sin armar el texto (`largoCelda`), o null. Los
 * lectores la usan antes de leer la fila, para que un texto enorme no se normalice una y otra vez.
 * Una celda combinada devuelve el texto de la principal: se mide con el tope de la columna de la
 * principal (p. ej. el título de una sección combinada sobre toda la fila) y se nombra esa columna.
 */
export function columnaMuyLarga<C extends string>(
  fila: Row,
  columnas: Record<C, number>,
  topes: Record<C, number>,
): C | null {
  const claves = Object.keys(columnas) as C[];
  const mayor = Math.max(...claves.map((k) => topes[k]));
  for (const clave of claves) {
    const celda = fila.getCell(columnas[clave]);
    const principal = celda.isMerged ? celda.master : celda;
    const duena =
      principal === celda ? clave : claves.find((k) => columnas[k] === Number(principal.col));
    const tope = duena ? topes[duena] : mayor;
    if (largoCelda(celda.value) > tope) return duena ?? clave;
  }
  return null;
}

/**
 * Así termina el título (celda A1) de la hoja INSTRUCCIONES de las plantillas. Esa hoja se ignora
 * sin aviso solo si lo tiene y no creció más que lo que genera `crearPlantilla`.
 */
export const MARCA_INSTRUCCIONES = ' · Comercializadora Interoffice';
const FILAS_MAXIMAS_INSTRUCCIONES = 30;

function esInstruccionesDePlantilla(hoja: Worksheet): boolean {
  return (
    comparable(hoja.name) === 'INSTRUCCIONES' &&
    hoja.actualRowCount <= FILAS_MAXIMAS_INSTRUCCIONES &&
    hoja.actualColumnCount <= 3 &&
    largoCelda(hoja.getCell('A1').value) <= 200 &&
    textoCelda(hoja.getCell('A1').value).endsWith(MARCA_INSTRUCCIONES.trim())
  );
}

export function hojasVisibles(libro: Workbook): Worksheet[] {
  return libro.worksheets.filter((h) => h.state === 'visible' || h.state === undefined);
}

/** "A", "A y B", "A, B y C" (o con "o"). */
export function unir(elementos: readonly string[], conjuncion: 'y' | 'o' = 'y'): string {
  return elementos.length <= 1
    ? (elementos[0] ?? '')
    : `${elementos.slice(0, -1).join(', ')} ${conjuncion} ${elementos.at(-1)!}`;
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
      if (largoCelda(celda.value) > LARGO_MAXIMO_TITULO) return;
      const nombre = comparable(textoCelda(celda.value));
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

export interface DefinicionEncabezado<C extends string> {
  /** Títulos que se aceptan en cada columna, ya pasados por `comparable`. */
  titulos: Record<C, readonly string[]>;
  /** Nombre de cada columna en los mensajes, como lo escribe la plantilla. */
  nombres: Record<C, string>;
  /** Cómo se nombra el encabezado en los mensajes. */
  descripcion: string;
}

/**
 * La única hoja visible que tiene el encabezado. Las demás se ignoran, pero las que tienen
 * contenido (salvo la hoja INSTRUCCIONES intacta de las plantillas) vuelven como avisos de
 * archivo: así se nota si el encabezado de la hoja buena estaba más abajo de la fila 10 y se tomó
 * otra. Los avisos dicen la posición de la hoja, no su nombre: el nombre lo escribe quien arma el
 * archivo.
 *
 * Falla si un título está en dos columnas o si una columna del encabezado está oculta o casi sin
 * ancho (lo que se importaría no se vería al revisar el archivo).
 */
export function hojaConEncabezado<C extends string>(
  libro: Workbook,
  limites: LimitesXlsx,
  { titulos, nombres, descripcion }: DefinicionEncabezado<C>,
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
    else if (hoja.actualRowCount > 0 && !esInstruccionesDePlantilla(hoja)) {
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
      `La columna "${nombres[repetida]}" aparece dos veces en el encabezado; deje solo una.`,
    );
  }
  for (const clave of Object.keys(columnas) as C[]) {
    const columna = hoja.getColumn(columnas[clave]);
    if (columna.hidden || (columna.width !== undefined && columna.width < 1)) {
      throw crearError(
        `La columna "${nombres[clave]}" está oculta en Excel; muéstrela y revise sus datos.`,
      );
    }
  }
  if (hoja.rowCount > limites.filasMaximas) {
    throw crearError(`La hoja tiene ${hoja.rowCount} filas; el máximo es ${limites.filasMaximas}.`);
  }
  return { hoja, filaEncabezado, columnas, avisos };
}
