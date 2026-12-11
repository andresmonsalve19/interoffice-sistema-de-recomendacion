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
 * Formatos con los que Excel muestra lo mismo que se importa, para documentos, correos y listas.
 * Cualquier otro puede ocultar el valor (`;;;`), cambiarlo por un texto (`0;0;0;"otro"`) o
 * escalarlo (`#,##0,`).
 */
const FORMATOS_LITERALES = new Set(['General', '@', '0', '#,##0']);

export function formatoMuestraElValor(formato: string | undefined): boolean {
  return formato === undefined || formato === '' || FORMATOS_LITERALES.has(formato);
}

/** Únicos caracteres de texto que puede mostrar el formato de un precio: el símbolo y separadores. */
const TEXTO_DE_PRECIO = /^[ $()-]*$/;

/**
 * El formato de un precio muestra el número tal cual. Solo se mira la primera sección (la de los
 * positivos): debe tener 0, # o ?, y solo puede mostrar además `$`, espacios, guiones y
 * paréntesis, entre comillas, escapados o como relleno (`_-`, `* `). Así se rechazan los textos
 * (`"250.000"`, `0 "mil"`), la escala (una coma que no va entre dígitos: `#,##0,`,
 * `#,##0,.00`), las fracciones, el porcentaje, la notación científica, los colores y las
 * condiciones. Se aceptan los formatos de moneda de los Excel actuales: `[$$-240A]#,##0`,
 * `[$$]#,##0.00`, `"$"#,##0.00` y el de contabilidad (`_-"$"\ * #,##0_-;...`).
 */
export function formatoDePrecioValido(formato: string | undefined): boolean {
  if (formato === undefined || formato === '' || formato === 'General') return true;
  let codigo = '';
  for (let i = 0; i < formato.length; i++) {
    const c = formato[i]!;
    if (c === ';') break;
    if (c === '"') {
      const fin = formato.indexOf('"', i + 1);
      if (fin < 0 || !TEXTO_DE_PRECIO.test(formato.slice(i + 1, fin))) return false;
      i = fin;
    } else if (c === '\\' || c === '_' || c === '*') {
      // Carácter escapado, espacio del ancho de otro o relleno: es texto.
      if (!TEXTO_DE_PRECIO.test(formato[i + 1] ?? 'x')) return false;
      i++;
    } else if (c === '[') {
      // Solo el símbolo $ con o sin idioma: [$$-240A], [$$], [$-240A].
      const fin = formato.indexOf(']', i);
      if (fin < 0 || !/^\[\$\$?(?:-[0-9A-Fa-f]{1,8})?\]$/.test(formato.slice(i, fin + 1))) {
        return false;
      }
      i = fin;
    } else codigo += c;
  }
  return (
    /^[0#?,. $()-]*$/.test(codigo) &&
    /[0#?]/.test(codigo) &&
    // La coma de miles va entre dígitos; cualquier otra divide entre 1000 al mostrar.
    !/(?<![0#?]),|,(?![0#?])/.test(codigo) &&
    // Un solo punto decimal, sin comas después.
    /^[^.]*(?:\.[^.,]*)?$/.test(codigo)
  );
}

/** Valor numérico de una celda (número, o resultado guardado de una fórmula); null si no hay. */
export function numeroCelda(valor: CellValue): number | null {
  if (typeof valor === 'number') return valor;
  if (valor !== null && typeof valor === 'object' && !(valor instanceof Date)) {
    if ('formula' in valor || 'sharedFormula' in valor) {
      return numeroCelda((valor as { result?: CellValue }).result ?? null);
    }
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
