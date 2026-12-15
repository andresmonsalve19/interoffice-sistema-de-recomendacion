/**
 * Plan de una importación de stock (ADR-009 §5, context/12 B20). Solo upsert: el archivo fija
 * el estado, el stock, la fecha y la nota de los productos que trae; los demás no se tocan
 * (y se avisan). Una fila sin producto es error. Cada cambio de cantidad deja un movimiento.
 */
import type { FilaStock } from '@interoffice/importacion';
import { PRODUCTOS_SIN_STOCK_NOMBRADOS } from '@interoffice/importacion';
import type { CambioImportacion, ProblemaImportacion } from '@interoffice/shared';
import {
  buscarProducto,
  etiquetaProducto,
  indicePorClave,
  type ProductoConId,
} from './productos.js';
import { citar, resumenVacio, type Plan } from './plan.js';

export interface ProductoStockBd extends ProductoConId {
  estado: FilaStock['estado'];
  stock: number | null;
  /** AAAA-MM-DD o nulo. */
  disponibleDesde: string | null;
  notaStock: string | null;
}

export interface OperacionStock {
  op: 'actualizar';
  fila: number;
  id: string;
  estado: FilaStock['estado'];
  stock: number | null;
  disponibleDesde: string | null;
  notaStock: string | null;
  /** Diferencia de cantidad (sin inventario cuenta como 0, como en el CRUD). */
  delta: number;
  /** Para la auditoría: los campos de antes. */
  antes: Omit<ProductoStockBd, 'id' | 'codigo' | 'referencia'>;
}

const CAMPOS = ['estado', 'stock', 'disponibleDesde', 'notaStock'] as const;

export function planStock(
  filas: readonly FilaStock[],
  productos: readonly ProductoStockBd[],
): Plan<OperacionStock> {
  const indice = indicePorClave(productos);
  const operaciones: OperacionStock[] = [];
  const cambios: CambioImportacion[] = [];
  const errores: ProblemaImportacion[] = [];
  const resumen = resumenVacio(filas.length);
  const vistos = new Set<string>();

  for (const f of filas) {
    const p = buscarProducto(indice, f, errores);
    if (!p) continue;
    vistos.add(p.id);
    const nuevo = {
      estado: f.estado,
      stock: f.stock,
      disponibleDesde: f.disponibleDesde,
      notaStock: f.nota,
    };
    const campos: CambioImportacion['campos'] = {};
    for (const c of CAMPOS) {
      if (p[c] !== nuevo[c]) campos[c] = { antes: p[c], despues: nuevo[c] };
    }
    if (Object.keys(campos).length === 0) {
      resumen.sinCambios++;
      continue;
    }
    operaciones.push({
      op: 'actualizar',
      fila: f.fila,
      id: p.id,
      ...nuevo,
      delta: (nuevo.stock ?? 0) - (p.stock ?? 0),
      antes: {
        estado: p.estado,
        stock: p.stock,
        disponibleDesde: p.disponibleDesde,
        notaStock: p.notaStock,
      },
    });
    cambios.push({
      fila: f.fila,
      accion: 'modificado',
      id: p.id,
      etiqueta: etiquetaProducto(p),
      campos,
    });
    resumen.modificados++;
  }

  // Los productos que el archivo no trae (B20): aviso, con los primeros nombrados.
  const fuera = productos.filter((p) => !vistos.has(p.id));
  const avisos: ProblemaImportacion[] = fuera.slice(0, PRODUCTOS_SIN_STOCK_NOMBRADOS).map((p) => ({
    fila: null,
    mensaje: `El producto ${citar(etiquetaProducto(p))} no está en el archivo: su stock no cambia.`,
  }));
  if (fuera.length > avisos.length) {
    avisos.push({
      fila: null,
      mensaje: `Y ${fuera.length - avisos.length} productos más no están en el archivo.`,
    });
  }
  return { operaciones, resumen, cambios, errores, avisos };
}
