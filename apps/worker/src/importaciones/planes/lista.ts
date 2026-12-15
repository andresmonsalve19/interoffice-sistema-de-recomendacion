/**
 * Plan de una importación de lista de precios (ADR-009 §5, context/12 B28).
 *
 * - Solo precios: cada fila debe ser un producto que ya existe, y cada paquete del archivo un
 *   paquete del catálogo con **exactamente** esos productos. Se busca por los productos y no por
 *   la clave de códigos, así los códigos repetidos (B26) no confunden.
 * - Un producto o paquete sin precio en la lista lo recibe; uno con otro precio lo cambia.
 * - En reemplazo, los precios de la lista que el archivo no trae se quitan.
 */
import type { FilaLista } from '@interoffice/importacion';
import type { CambioImportacion, ProblemaImportacion } from '@interoffice/shared';
import {
  buscarProducto,
  etiquetaProducto,
  indicePorClave,
  type ProductoConId,
} from './productos.js';
import { citar, resumenVacio, type Plan } from './plan.js';
import type { ModoPlan } from './clientes.js';

export interface ProductoListaBd extends ProductoConId {
  activo: boolean;
}

export interface PaqueteBd {
  id: string;
  nombre: string;
  productIds: readonly string[];
}

export interface PrecioBd {
  id: string;
  productId: string | null;
  bundleId: string | null;
  precio: number;
}

/** Un artículo con precio: un producto o un paquete. */
type Articulo = { productId: string; bundleId: null } | { productId: null; bundleId: string };

export type OperacionLista =
  | ({ op: 'crear'; fila: number; precio: number } & Articulo)
  | ({ op: 'actualizar'; fila: number; id: string; precio: number; antes: number } & Articulo)
  | ({ op: 'quitar'; id: string; antes: number } & Articulo);

const claveIds = (ids: readonly string[]) => [...ids].sort().join(',');

export function planLista(
  filas: readonly FilaLista[],
  productos: readonly ProductoListaBd[],
  paquetes: readonly PaqueteBd[],
  precios: readonly PrecioBd[],
  modo: ModoPlan,
): Plan<OperacionLista> {
  const indice = indicePorClave(productos);
  const paquetePorProductos = new Map(paquetes.map((p) => [claveIds(p.productIds), p]));
  const precioDe = new Map(precios.map((p) => [p.productId ?? p.bundleId, p]));
  const operaciones: OperacionLista[] = [];
  const cambios: CambioImportacion[] = [];
  const errores: ProblemaImportacion[] = [];
  const avisos: ProblemaImportacion[] = [];
  const resumen = resumenVacio(filas.length);
  const conPrecio = new Set<string>();

  const fijar = (fila: number, articulo: Articulo, precio: number, etiqueta: string) => {
    const id = articulo.productId ?? articulo.bundleId;
    conPrecio.add(id);
    const actual = precioDe.get(id);
    if (!actual) {
      operaciones.push({ op: 'crear', fila, ...articulo, precio });
      cambios.push({
        fila,
        accion: 'nuevo',
        id: null,
        etiqueta,
        campos: { precio: { antes: null, despues: precio } },
      });
      resumen.nuevos++;
    } else if (actual.precio !== precio) {
      operaciones.push({
        op: 'actualizar',
        fila,
        id: actual.id,
        ...articulo,
        precio,
        antes: actual.precio,
      });
      cambios.push({
        fila,
        accion: 'modificado',
        id: actual.id,
        etiqueta,
        campos: { precio: { antes: actual.precio, despues: precio } },
      });
      resumen.modificados++;
    } else {
      resumen.sinCambios++;
    }
  };

  // Las filas de cada paquete, en el orden del archivo.
  const filasDePaquete = new Map<string, FilaLista[]>();
  for (const f of filas) {
    if (f.paquete === null) {
      const p = buscarProducto(indice, f, errores);
      if (!p || f.precio === null) continue;
      if (!p.activo) {
        avisos.push({
          fila: f.fila,
          mensaje: `El producto ${citar(etiquetaProducto(p))} está desactivado: su precio se guarda, pero no se muestra.`,
        });
      }
      fijar(f.fila, { productId: p.id, bundleId: null }, f.precio, etiquetaProducto(p));
    } else {
      const grupo = filasDePaquete.get(f.paquete) ?? [];
      grupo.push(f);
      filasDePaquete.set(f.paquete, grupo);
    }
  }
  // Los paquetes van después de los productos sueltos, en el orden de su primera fila.
  for (const grupo of filasDePaquete.values()) {
    const primera = grupo[0]!.fila;
    const ultima = grupo.at(-1)!.fila;
    const encontrados = grupo.map((f) => buscarProducto(indice, f, errores));
    const precio = grupo.find((f) => f.precio !== null)?.precio ?? null;
    if (encontrados.some((p) => p === null) || precio === null) continue;
    const paquete = paquetePorProductos.get(claveIds(encontrados.map((p) => p!.id)));
    if (!paquete) {
      errores.push({
        fila: primera,
        mensaje: `Las filas ${primera} a ${ultima} forman un paquete que no existe en el catálogo con esos productos: créelo en el admin antes de importar.`,
      });
      continue;
    }
    fijar(primera, { productId: null, bundleId: paquete.id }, precio, paquete.nombre);
  }

  if (modo === 'REEMPLAZO') {
    const fuera = precios
      .filter((p) => !conPrecio.has(p.productId ?? p.bundleId!))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const nombres = new Map<string, string>([
      ...productos.map((p) => [p.id, etiquetaProducto(p)] as const),
      ...paquetes.map((p) => [p.id, p.nombre] as const),
    ]);
    for (const p of fuera) {
      const articulo: Articulo =
        p.productId !== null
          ? { productId: p.productId, bundleId: null }
          : { productId: null, bundleId: p.bundleId! };
      operaciones.push({ op: 'quitar', id: p.id, ...articulo, antes: p.precio });
      cambios.push({
        fila: null,
        accion: 'quitado',
        id: p.id,
        etiqueta: nombres.get(p.productId ?? p.bundleId!) ?? '',
        campos: { precio: { antes: p.precio, despues: null } },
      });
      resumen.quitados++;
    }
  }
  return { operaciones, resumen, cambios, errores, avisos };
}
