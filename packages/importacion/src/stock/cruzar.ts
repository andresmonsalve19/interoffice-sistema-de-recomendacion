/**
 * Cruza el stock leído con los productos que existen (los de una lista leída o los de la BD), por
 * la clave natural de ADR-003 (código y referencia).
 *
 * - Una fila de stock sin producto = error: no hay a qué aplicarle el stock (suele ser un código o
 *   una referencia mal escrita).
 * - Un producto sin fila de stock = aviso de archivo: el archivo no dice nada de él.
 */
import { claveProducto, normalizarCodigo } from '@interoffice/db/normalizacion';
import type { Problema } from '../xlsx/libro.js';
import type { FilaStock } from './leer-stock.js';

export interface ProductoConClave {
  codigo: string | null;
  referencia: string;
}

/** Cuántos productos sin stock se nombran uno por uno; del resto solo se da el número. */
export const PRODUCTOS_SIN_STOCK_NOMBRADOS = 20;

export function cruzarStock(
  stock: readonly FilaStock[],
  productos: readonly ProductoConClave[],
): { errores: Problema[]; avisos: Problema[] } {
  const clave = (p: ProductoConClave) => claveProducto(normalizarCodigo(p.codigo), p.referencia);
  // Los textos van entre comillas con JSON.stringify: una comilla o un salto de línea en la
  // referencia no confunden el mensaje.
  const citar = (texto: string) => JSON.stringify(texto);
  const existentes = new Set(productos.map(clave));
  const conStock = new Set(stock.map(clave));

  const errores: Problema[] = stock
    .filter((f) => !existentes.has(clave(f)))
    .map((f) => ({
      fila: f.fila,
      mensaje:
        f.codigo === null
          ? `No hay ningún producto sin código con la referencia ${citar(f.referencia)}.`
          : `No hay ningún producto con el código ${citar(f.codigo)} y la referencia ${citar(f.referencia)}.`,
    }));

  // Una vez por producto, aunque venga repetido en la entrada.
  const vistos = new Set<string>();
  const sinStock = productos.filter((p) => {
    const k = clave(p);
    if (conStock.has(k) || vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
  const avisos: Problema[] = sinStock.slice(0, PRODUCTOS_SIN_STOCK_NOMBRADOS).map((p) => ({
    fila: null,
    mensaje: `El producto ${citar(p.referencia)}${p.codigo ? ` (${citar(p.codigo)})` : ''} no está en el archivo de stock.`,
  }));
  const resto = sinStock.length - avisos.length;
  if (resto > 0) {
    avisos.push({
      fila: null,
      mensaje: `Y ${resto} productos más no están en el archivo de stock.`,
    });
  }
  return { errores, avisos };
}
