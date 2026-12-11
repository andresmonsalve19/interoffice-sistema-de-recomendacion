/**
 * Utilidades sobre exceljs. Nunca se evalúan fórmulas: de una celda con fórmula solo se usa el
 * resultado que Excel guardó (las listas de Interoffice tienen fórmulas con referencias a
 * libros externos, p. ej. `+[1]DISTRIBUIDOR!E4/0.75`).
 */
import type { Cell, CellValue, Worksheet } from 'exceljs';

/** Texto de una celda sin espacios al inicio ni al final ('' si está vacía). */
export function textoCelda(valor: CellValue): string {
  return textoCrudo(valor).trim();
}

function textoCrudo(valor: CellValue): string {
  if (valor === null || valor === undefined) return '';
  if (valor instanceof Date) return valor.toISOString().slice(0, 10);
  if (typeof valor !== 'object') return String(valor);
  if ('richText' in valor) return valor.richText.map((t) => t.text).join('');
  if ('error' in valor) return '';
  if ('formula' in valor || 'sharedFormula' in valor) {
    return textoCrudo((valor as { result?: CellValue }).result ?? null);
  }
  // Hipervínculo: `text` puede ser texto o texto enriquecido (Excel enlaza los correos que se pegan).
  if ('text' in valor) return textoCrudo(valor.text);
  return '';
}

/**
 * Largo del texto de una celda **sin armarlo**: O(1) para texto plano y O(tramos) para texto con
 * formato (≤ 256, `prepararXlsx`). Sirve para rechazar un texto enorme antes de normalizarlo; una
 * celda combinada devuelve el valor de la principal, así que el mismo texto se lee en cada celda
 * del rango.
 */
export function largoCelda(valor: CellValue): number {
  if (valor === null || valor === undefined) return 0;
  if (typeof valor === 'string') return valor.length;
  // Una fecha se lee como AAAA-MM-DD (textoCelda).
  if (valor instanceof Date) return 10;
  if (typeof valor !== 'object') return String(valor).length;
  if ('richText' in valor) {
    let largo = valor.richText.length;
    // Un tramo puede venir sin <t> (solo formato).
    for (const tramo of valor.richText) largo += (tramo.text as string | undefined)?.length ?? 0;
    return largo;
  }
  if ('formula' in valor || 'sharedFormula' in valor) {
    return largoCelda((valor as { result?: CellValue }).result ?? null);
  }
  if ('text' in valor) return largoCelda(valor.text);
  return 0;
}

/**
 * Formatos con los que Excel muestra lo mismo que se importa, para los datos de clientes.
 * Cualquier otro puede ocultar el valor (`;;;`), cambiarlo por un texto (`0;0;0;"otro"`) o
 * escalarlo (`#,##0,`). `0` y `#,##0` redondean los decimales, pero un documento con
 * decimales ya es un error.
 */
const FORMATOS_LITERALES = new Set(['General', '@', '0', '#,##0']);

export function formatoMuestraElValor(formato: string | undefined): boolean {
  return formato === undefined || formato === '' || FORMATOS_LITERALES.has(formato);
}

/** Solo General o Texto: el formato no cambia ni redondea lo que se ve (código y referencia). */
export function formatoDeTexto(formato: string | undefined): boolean {
  return formato === undefined || formato === '' || formato === 'General' || formato === '@';
}

/**
 * Por qué una celda de código o referencia no sirve para identificar el producto, o null si sirve.
 * - `formato`: no es General ni Texto; un formato como `General;General;General;"SIL-100"`
 *   mostraría otro código del que se importa.
 * - `numero`: es un número con decimales (99.6 se ve "100") o de 12 cifras o más (se ve en
 *   notación científica, 1,23457E+11).
 */
export function problemaDeClave(celda: Cell): 'formato' | 'numero' | null {
  if (!formatoDeTexto(celda.numFmt)) return 'formato';
  const numero = numeroCelda(celda.value);
  if (numero !== null && !(Number.isInteger(numero) && Math.abs(numero) < 1e11)) return 'numero';
  return null;
}

/** Formato de contabilidad de los Excel de Interoffice (número 42), como lo escribe Excel. */
const CONTABILIDAD = '_-"$"\\ * #,##0_-;\\-"$"\\ * #,##0_-;_-"$"\\ * "-"_-;_-@_-';

/**
 * Formatos de precio aceptados, tal como los entrega exceljs (sin las \ del código: la revisión
 * de styles.xml solo acepta escapar caracteres que se ven igual con o sin \). Es una lista
 * cerrada y no una gramática: cada ronda de la auditoría encontró una forma de que un formato
 * "válido" mostrara otro número (escala con comas, textos, decimales que parecen miles en
 * Excel en inglés: #,##0.000 muestra 250.000 sobre 250). Son los de los Excel actuales de
 * Interoffice y los de número de Excel.
 */
const FORMATOS_DE_PRECIO = new Set([
  'General',
  '0',
  '0.00',
  '#,##0',
  '#,##0.00',
  '#,##0_);(#,##0)',
  '[$$-240A]#,##0',
  '[$$]#,##0',
  '[$$]#,##0.00',
  '"$"#,##0',
  '"$"#,##0.00',
  CONTABILIDAD.replace(/\\(.)/g, '$1'),
]);

/** El formato del precio muestra el número tal cual (ver FORMATOS_DE_PRECIO). */
export function formatoDePrecioValido(formato: string | undefined): boolean {
  return formato === undefined || formato === '' || FORMATOS_DE_PRECIO.has(formato);
}

/**
 * Formatos de fecha que muestran día, mes y año completos y sin ambigüedad en Colombia: otro
 * (`yyyy`, `mmm-yy`) ocultaría parte de la fecha que se importa.
 */
const FORMATOS_DE_FECHA = new Set([
  'yyyy-mm-dd',
  'yyyy/mm/dd',
  'dd/mm/yyyy',
  'd/mm/yyyy',
  'd/m/yyyy',
  'dd-mm-yyyy',
]);

/**
 * El integrado 14, la fecha corta de la configuración regional: el que pone Excel al escribir una
 * fecha en una celda General. En Colombia se ve 1/02/2027, pero en Excel en inglés de EE. UU. se
 * ve 2/1/2027, así que el lector lo acepta con un aviso que dice la fecha. Un formato propio con
 * el mismo código (que Excel muestra 02-01-27) se rechaza en `styles.xml` (auditoría de la 2.5).
 */
export const FECHA_CORTA_REGIONAL = 'mm-dd-yy';

/**
 * Excel agrega `;@` (sección de texto: muestra el texto tal cual) y un prefijo de idioma
 * (`[$-240A]`) a los formatos que se eligen en "Formato de celdas". exceljs ya quitó las `\`.
 * El prefijo va por lista cerrada de idiomas con calendario gregoriano: sus bytes altos cambian
 * el calendario (`[$-1070000]` muestra el año budista) y `F400`/`F800` son la hora y la fecha
 * larga del sistema (verificación de la auditoría de la 2.5).
 */
const PREFIJO_DE_IDIOMA = /^\[\$-(?:240A|C0A|80A|409)\]/i;

export function formatoDeFechaValido(formato: string | undefined): boolean {
  if (formato === undefined) return false;
  const limpio = formato.replace(PREFIJO_DE_IDIOMA, '').replace(/;@$/, '');
  return FORMATOS_DE_FECHA.has(limpio);
}

export type TipoDeValor = 'vacio' | 'texto' | 'numero' | 'fecha' | 'logico' | 'error';

/**
 * Qué guarda una celda sin fórmulas. Un hipervínculo se mira por dentro: exceljs envuelve el valor
 * (`{ text, hyperlink }`), también una fecha o un número.
 */
export function tipoDeValor(valor: CellValue): TipoDeValor {
  if (valor === null || valor === undefined) return 'vacio';
  if (valor instanceof Date) return 'fecha';
  if (typeof valor === 'number') return 'numero';
  if (typeof valor === 'boolean') return 'logico';
  if (typeof valor === 'string') return 'texto';
  if ('error' in valor) return 'error';
  if ('richText' in valor) return 'texto';
  if ('hyperlink' in valor && 'text' in valor) return tipoDeValor(valor.text);
  return 'texto';
}

/** El valor de un hipervínculo (`{ text, hyperlink }`) o el mismo valor. */
export function sinHipervinculo(valor: CellValue): CellValue {
  return valor !== null && typeof valor === 'object' && 'hyperlink' in valor && 'text' in valor
    ? valor.text
    : valor;
}

/** Valor numérico de una celda (número, o resultado guardado de una fórmula); null si no hay. */
export function numeroCelda(valor: CellValue): number | null {
  if (typeof valor === 'number') return valor;
  if (valor !== null && typeof valor === 'object' && !(valor instanceof Date)) {
    if ('formula' in valor || 'sharedFormula' in valor) {
      return numeroCelda((valor as { result?: CellValue }).result ?? null);
    }
    // Con hipervínculo, exceljs envuelve el valor: { text, hyperlink }.
    if ('text' in valor) return numeroCelda(valor.text);
  }
  return null;
}

export interface Rango {
  filaDesde: number;
  filaHasta: number;
  columnaDesde: number;
  columnaHasta: number;
}

/** Rangos combinados de la hoja, por la dirección de su celda principal (p. ej. "E110"). */
export function rangosCombinados(hoja: Worksheet): Map<string, Rango> {
  const rangos = new Map<string, Rango>();
  for (const texto of hoja.model.merges) {
    const [desde, hasta] = texto.split(':');
    if (!desde) continue;
    const a = direccion(desde);
    const b = direccion(hasta ?? desde);
    rangos.set(desde.replace(/\$/g, '').toUpperCase(), {
      filaDesde: Math.min(a.fila, b.fila),
      filaHasta: Math.max(a.fila, b.fila),
      columnaDesde: Math.min(a.columna, b.columna),
      columnaHasta: Math.max(a.columna, b.columna),
    });
  }
  return rangos;
}

/** "E110" → { columna: 5, fila: 110 }. */
export function direccion(texto: string): { columna: number; fila: number } {
  const m = /^\$?([A-Z]{1,3})\$?(\d+)$/i.exec(texto);
  if (!m) throw new Error(`Dirección de celda inválida: ${texto}`);
  let columna = 0;
  for (const letra of m[1]!.toUpperCase()) columna = columna * 26 + (letra.charCodeAt(0) - 64);
  return { columna, fila: Number(m[2]) };
}

/** Rango combinado que contiene la celda, o null. */
export function rangoDeCelda(rangos: Map<string, Rango>, celda: Cell): Rango | null {
  if (!celda.isMerged) return null;
  return rangos.get(celda.master.address) ?? null;
}
