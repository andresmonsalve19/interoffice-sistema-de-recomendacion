/** Topes técnicos de la revisión de un .xlsx (archivo.ts). */

export interface LimitesXlsx {
  /** Tamaño máximo del archivo subido (docs/03: Excel ≤ 10 MB). */
  bytesMaximos: number;
  /** Suma máxima del contenido descomprimido (real, no el declarado). */
  bytesDescomprimidosMaximos: number;
  /** Máximo de partes del ZIP. */
  entradasMaximas: number;
  /** Máximo de hojas, ocultas incluidas (las listas actuales tienen 1). */
  hojasMaximas: number;
  /** Máximo de filas por hoja (docs/03: Excel con límite de filas). */
  filasMaximas: number;
  /** Máximo de celdas en todo el libro, y de textos compartidos. */
  celdasMaximas: number;
  /** Máximo de rangos (celdas combinadas y validaciones) en todo el libro. */
  rangosMaximos: number;
  /** Suma máxima de celdas cubiertas por esos rangos, en todo el libro. */
  celdasEnRangosMaximas: number;
  /** Máximo de elementos XML en todo el libro. */
  elementosXmlMaximos: number;
  /**
   * Máximo de caracteres de texto en las celdas de todo el libro, contando un texto compartido
   * una vez por cada celda que lo usa (es lo que recorren los lectores).
   */
  textoMaximo: number;
  /** Máximo de caracteres de un texto (el de una celda de Excel es 32 767). */
  largoTextoMaximo: number;
}

export interface RevisionXlsx {
  /** Rechazar cualquier celda con fórmula (`<f>`), aunque esté en una hoja oculta. */
  sinFormulas?: boolean;
}

/**
 * Límites técnicos, no de negocio. Referencia: los Excel actuales de listas pesan ~130 KB
 * (~250 KB descomprimidos) y tienen 17–19 partes, ~190 filas y 30 rangos combinados.
 */
export const LIMITES_XLSX: LimitesXlsx = {
  bytesMaximos: 10 * 1024 * 1024,
  bytesDescomprimidosMaximos: 20 * 1024 * 1024,
  entradasMaximas: 100,
  hojasMaximas: 5,
  filasMaximas: 5_000,
  celdasMaximas: 100_000,
  rangosMaximos: 1_000,
  celdasEnRangosMaximas: 100_000,
  elementosXmlMaximos: 1_000_000,
  textoMaximo: 8_000_000,
  largoTextoMaximo: 32_767,
};
