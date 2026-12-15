import { createHash } from 'node:crypto';
import type {
  CambioImportacion,
  ProblemaImportacion,
  ResumenImportacion,
} from '@interoffice/shared';

/**
 * Lo que una importación haría en la BD (ADR-009 §3). Lo arma una función pura con las filas
 * del archivo y el estado de la BD: en la vista previa se guarda su huella, y al aplicar se
 * rearma con las filas bloqueadas; si la huella cambió, no se aplica.
 */
export interface Plan<Operacion> {
  /** Solo lo que cambia, en un orden fijo (el de las filas; lo quitado, por id). */
  operaciones: Operacion[];
  resumen: ResumenImportacion;
  /** Para la vista previa (sin datos personales en claro). */
  cambios: CambioImportacion[];
  /** Impiden aplicar. */
  errores: ProblemaImportacion[];
  avisos: ProblemaImportacion[];
}

/** SHA-256 de las operaciones: mismo plan, misma huella. */
export function huellaDe(operaciones: readonly unknown[]): string {
  return createHash('sha256').update(JSON.stringify(operaciones)).digest('hex');
}

export function resumenVacio(filas: number): ResumenImportacion {
  return { filas, nuevos: 0, modificados: 0, sinCambios: 0, quitados: 0 };
}

/** Comillas de JSON: una comilla o un salto de línea del archivo no confunden el mensaje. */
export const citar = (texto: string) => JSON.stringify(texto);
