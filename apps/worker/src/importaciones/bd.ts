import { Prisma, type ClientePrisma } from '@interoffice/db';
import type { ClienteBd } from './planes/clientes.js';
import type { PaqueteBd, PrecioBd, ProductoListaBd } from './planes/lista.js';
import type { ProductoStockBd } from './planes/stock.js';

/** El cliente Prisma dentro de una transacción (o fuera, para la vista previa). */
export type Consultas = Omit<
  ClientePrisma,
  '$transaction' | '$connect' | '$disconnect' | '$on' | '$extends'
>;

/**
 * Lecturas de la BD para armar un plan. Al aplicar (`bloquear`), las filas quedan bloqueadas
 * hasta el final de la transacción, en el orden de siempre (ADR-008 §4): productos, luego
 * paquetes, luego la lista; cada tabla por id. En la vista previa se leen sin bloquear.
 */
const bloqueo = (bloquear: boolean, modo: 'UPDATE' | 'SHARE') =>
  bloquear ? Prisma.raw(`FOR ${modo}`) : Prisma.empty;

/** Id de cada lista por su número. Se comparten: borrar una lista espera a la importación. */
export async function listasPorNumero(bd: Consultas, bloquear: boolean) {
  const filas = await bd.$queryRaw<{ id: string; numero: number }[]>`
    SELECT id::text, numero FROM "PriceList" ORDER BY id ${bloqueo(bloquear, 'SHARE')}`;
  return new Map(filas.map((l) => [l.numero, l.id]));
}

/**
 * Los clientes con alguno de esos documentos y, en reemplazo, además todos los activos.
 * Sin columnas secretas (`$queryRaw` no aplica `omit`): solo las de la comparación.
 */
export function clientesDe(
  bd: Consultas,
  documentos: readonly { tipoDoc: string; documento: string }[],
  reemplazo: boolean,
  bloquear: boolean,
): Promise<ClienteBd[]> {
  const tipos = JSON.stringify(documentos.map((d) => [d.tipoDoc, d.documento]));
  return bd.$queryRaw<ClienteBd[]>`
    SELECT c.id::text, c.tipo::text, c."tipoDoc"::text, c.documento, c.dv::int, c.nombre,
           c.email, c."priceListId"::text, c.activo
    FROM "Client" c
    WHERE (c."tipoDoc", c.documento) IN (
            SELECT (d->>0)::"TipoDocumento", d->>1 FROM jsonb_array_elements(${tipos}::jsonb) AS d)
       OR (${reemplazo} AND c.activo)
    ORDER BY c.id ${bloqueo(bloquear, 'UPDATE')}`;
}

/** Todos los productos con su inventario (el stock los cambia: se bloquean para escribir). */
export function productosConStock(bd: Consultas, bloquear: boolean): Promise<ProductoStockBd[]> {
  return bd.$queryRaw<ProductoStockBd[]>`
    SELECT id::text, codigo, referencia, estado::text, stock,
           to_char("disponibleDesde", 'YYYY-MM-DD') AS "disponibleDesde", "notaStock"
    FROM "Product" ORDER BY id ${bloqueo(bloquear, 'UPDATE')}`;
}

/**
 * Productos, paquetes y precios de una lista. Los productos y los paquetes se comparten (que no
 * cambien ni se borren mientras tanto); la lista y sus precios se bloquean para escribir. El
 * CRUD de precios comparte la fila de la lista antes de tocar un precio, así que espera a la
 * importación (y la importación, a él). Devuelve nulo si la lista ya no existe.
 */
export async function datosDeLista(bd: Consultas, listaId: string, bloquear: boolean) {
  const productos = await bd.$queryRaw<ProductoListaBd[]>`
    SELECT id::text, codigo, referencia, activo
    FROM "Product" ORDER BY id ${bloqueo(bloquear, 'SHARE')}`;
  if (bloquear) {
    await bd.$queryRaw`SELECT id FROM "ProductBundle" ORDER BY id FOR SHARE`;
  }
  const paquetes = await bd.$queryRaw<PaqueteBd[]>`
    SELECT b.id::text, b.nombre,
           coalesce(array_agg(i."productId"::text ORDER BY i."productId")
                    FILTER (WHERE i."productId" IS NOT NULL), '{}') AS "productIds"
    FROM "ProductBundle" b LEFT JOIN "BundleItem" i ON i."bundleId" = b.id
    GROUP BY b.id ORDER BY b.id`;
  const lista = await bd.$queryRaw<{ id: string }[]>`
    SELECT id::text FROM "PriceList" WHERE id = ${listaId}::uuid ${bloqueo(bloquear, 'UPDATE')}`;
  if (lista.length === 0) return null;
  const precios = await bd.$queryRaw<PrecioBd[]>`
    SELECT id::text, "productId"::text, "bundleId"::text, precio
    FROM "PriceListItem" WHERE "priceListId" = ${listaId}::uuid
    ORDER BY id ${bloqueo(bloquear, 'UPDATE')}`;
  return { productos, paquetes, precios };
}
