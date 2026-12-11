/** Lo que costaría a exceljs cargar el libro, medido parte por parte antes de entregárselo. */
import { ArchivoInvalidoError } from './errores.js';
import type { LimitesXlsx } from './limites.js';

/** Lo que exceljs crearía al cargar el libro entero, también las hojas ocultas. */
export interface Presupuesto {
  elementos: number;
  celdas: number;
  rangos: number;
  celdasEnRangos: number;
  /** Caracteres de texto de las celdas (cada uso de un texto compartido cuenta). */
  texto: number;
}

export function nuevoPresupuesto(): Presupuesto {
  return { elementos: 0, celdas: 0, rangos: 0, celdasEnRangos: 0, texto: 0 };
}

/** Suma al presupuesto de texto del libro lo que costará leer una celda. */
export function sumarTexto(costo: number, limites: LimitesXlsx, presupuesto: Presupuesto): void {
  presupuesto.texto += costo;
  if (presupuesto.texto > limites.textoMaximo) throw demasiado('texto');
}

export function contarElemento(presupuesto: Presupuesto, limites: LimitesXlsx): void {
  if (++presupuesto.elementos > limites.elementosXmlMaximos) throw demasiado('contenido');
}

export const demasiado = (que: string) =>
  new ArchivoInvalidoError(`El archivo tiene demasiado contenido (${que}) para importarlo.`);

export const textoLargo = (limites: LimitesXlsx) =>
  new ArchivoInvalidoError(
    `Hay una celda con más de ${limites.largoTextoMaximo} caracteres (el máximo de Excel).`,
  );
