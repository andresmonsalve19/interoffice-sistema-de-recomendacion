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
  if (typeof valor !== 'object' || valor instanceof Date) return String(valor).length;
  if ('richText' in valor) {
    let largo = valor.richText.length;
    for (const tramo of valor.richText) largo += tramo.text.length;
    return largo;
  }
  if ('formula' in valor || 'sharedFormula' in valor) {
    return largoCelda((valor as { result?: CellValue }).result ?? null);
  }
  if ('text' in valor) return largoCelda(valor.text);
  return 0;
}

/**
 * El formato de número tiene una sección vacía (p. ej. `;;;`): Excel no muestra el valor, y lo
 * que se importaría no se ve al revisar el archivo.
 */
export function formatoQueOculta(formato: string | undefined): boolean {
  if (!formato) return false;
  const secciones = formato.split(';');
  return secciones.length > 1 && secciones.some((s) => s.trim() === '');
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
