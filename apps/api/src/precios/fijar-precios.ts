import type { ClientePrisma } from '@interoffice/db';
import type { AuditoriaService, ConsultasAuditoria } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { ErrorApi } from '../comun/error-api.js';

/** Precio de un producto en una lista: COP sin IVA, entero y mayor que 0. */
export interface PrecioDeLista {
  listaId: string;
  precio: number;
}

/**
 * Pone en fila los cambios de un mismo precio (lista + artículo) hasta el final de la
 * transacción. Los bloqueos de la lista y del producto son compartidos y no se esperan entre sí:
 * sin esto, dos guardados a la vez leerían el mismo «antes» y la auditoría perdería uno.
 */
export async function bloquearPrecio(
  tx: Pick<ClientePrisma, '$queryRaw'>,
  listaId: string,
  articulo: string,
): Promise<void> {
  const clave = `precio:${listaId}:${articulo}`;
  await tx.$queryRaw`SELECT 1 AS listo FROM pg_advisory_xact_lock(hashtext(${clave}))`;
}

const CAMPOS = {
  id: true,
  priceListId: true,
  productId: true,
  bundleId: true,
  precio: true,
  updatedAt: true,
} as const;

/**
 * Fija los precios de un producto en varias listas dentro de la transacción del llamador, y deja
 * cada uno en la auditoría (`precio.creado` o `precio.cambiado`, con el antes y el después),
 * igual que `PUT listas/:id/productos/:productoId`. Lo usan «Nuevo producto» y «Cambiar precios»
 * de la ficha: todos los precios quedan o ninguno.
 *
 * Comparte la fila de cada lista hasta el final, en orden de id para no cruzarse con otra
 * transacción: una importación de esa lista la bloquea para escribir (ADR-009).
 */
export async function fijarPreciosAuditados(
  tx: Pick<ClientePrisma, '$queryRaw' | 'priceListItem'> & ConsultasAuditoria,
  auditoria: AuditoriaService,
  actor: Actor,
  productoId: string,
  precios: readonly PrecioDeLista[],
) {
  const ordenados = [...precios].sort((a, b) => a.listaId.localeCompare(b.listaId));
  for (const { listaId } of ordenados) {
    const filas = await tx.$queryRaw<{ id: string }[]>`
      SELECT id::text FROM "PriceList" WHERE id = ${listaId}::uuid FOR SHARE`;
    if (filas.length === 0) {
      throw new ErrorApi(400, 'entrada_invalida', 'Revise los datos enviados.', [
        { campo: `precios.${listaId}`, mensaje: 'La lista de precios no existe.' },
      ]);
    }
  }
  const resultado = [];
  for (const { listaId, precio } of ordenados) {
    await bloquearPrecio(tx, listaId, `producto:${productoId}`);
    const antes = await tx.priceListItem.findFirst({
      where: { priceListId: listaId, productId: productoId },
      select: CAMPOS,
    });
    if (antes?.precio === precio) {
      resultado.push(antes);
      continue;
    }
    const despues = await tx.priceListItem.upsert({
      where: { priceListId_productId: { priceListId: listaId, productId: productoId } },
      create: { priceListId: listaId, productId: productoId, precio },
      update: { precio },
      select: CAMPOS,
    });
    await auditoria.registrarCambio(
      {
        ...actor,
        accion: antes ? 'precio.cambiado' : 'precio.creado',
        entidad: 'PriceListItem',
        entidadId: despues.id,
        antes,
        despues,
      },
      tx,
    );
    resultado.push(despues);
  }
  return resultado;
}
