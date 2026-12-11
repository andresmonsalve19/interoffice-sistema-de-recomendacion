import type { ClientePrisma, Prisma } from '@interoffice/db';
import type { AuditoriaService, ConsultasAuditoria } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';

/**
 * Quita los precios que cumplen `donde` y deja cada uno en la auditoría (`precio.quitado`),
 * igual que si el admin los quitara a mano. La usan los cambios que se llevan precios por
 * delante: borrar un producto, un paquete o una lista, y cambiarle los productos a un paquete
 * (context/12 B25). Sin ella, la cascada de la BD los borraría sin rastro (revisión de la 3.4).
 * Devuelve cuántos quitó.
 */
export async function quitarPreciosAuditados(
  tx: Pick<ClientePrisma, 'priceListItem'> & ConsultasAuditoria,
  auditoria: AuditoriaService,
  actor: Actor,
  donde: Prisma.PriceListItemWhereInput,
): Promise<number> {
  const precios = await tx.priceListItem.findMany({
    where: donde,
    orderBy: { id: 'asc' },
    select: { id: true, priceListId: true, productId: true, bundleId: true, precio: true },
  });
  if (precios.length === 0) return 0;
  await tx.priceListItem.deleteMany({ where: { id: { in: precios.map((p) => p.id) } } });
  for (const precio of precios) {
    await auditoria.registrarCambio(
      {
        ...actor,
        accion: 'precio.quitado',
        entidad: 'PriceListItem',
        entidadId: precio.id,
        antes: precio,
        despues: null,
      },
      tx,
    );
  }
  return precios.length;
}
