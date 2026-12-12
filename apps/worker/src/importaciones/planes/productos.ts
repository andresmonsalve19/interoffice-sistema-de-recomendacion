import { claveProducto, normalizarCodigo } from '@interoffice/db/normalizacion';
import type { ProblemaImportacion } from '@interoffice/shared';
import { citar } from './plan.js';

/** Lo mínimo para ubicar un producto por su clave natural (ADR-003). */
export interface ProductoConId {
  id: string;
  codigo: string | null;
  referencia: string;
}

export const claveDe = (p: { codigo: string | null; referencia: string }) =>
  claveProducto(normalizarCodigo(p.codigo), p.referencia);

/**
 * Índice de productos por clave. Dos productos con la misma clave normalizada (p. ej. la
 * referencia con dos espacios en uno) quedan como ambiguos: una fila que los nombre es error.
 */
export function indicePorClave<P extends ProductoConId>(productos: readonly P[]) {
  const indice = new Map<string, P | 'ambiguo'>();
  for (const p of productos) {
    const k = claveDe(p);
    indice.set(k, indice.has(k) ? 'ambiguo' : p);
  }
  return indice;
}

/** Busca el producto de una fila; si no está (o es ambiguo), agrega el error. */
export function buscarProducto<P extends ProductoConId>(
  indice: ReadonlyMap<string, P | 'ambiguo'>,
  fila: { fila: number; codigo: string | null; referencia: string },
  errores: ProblemaImportacion[],
): P | null {
  const encontrado = indice.get(claveDe(fila));
  const nombre =
    fila.codigo === null
      ? `sin código con la referencia ${citar(fila.referencia)}`
      : `con el código ${citar(fila.codigo)} y la referencia ${citar(fila.referencia)}`;
  if (encontrado === undefined) {
    errores.push({
      fila: fila.fila,
      mensaje: `No hay ningún producto ${nombre}: créelo en el admin antes de importar.`,
    });
    return null;
  }
  if (encontrado === 'ambiguo') {
    errores.push({ fila: fila.fila, mensaje: `Hay más de un producto ${nombre}.` });
    return null;
  }
  return encontrado;
}

export const etiquetaProducto = (p: { codigo: string | null; referencia: string }) =>
  p.codigo === null ? p.referencia : `${p.codigo} · ${p.referencia}`;
