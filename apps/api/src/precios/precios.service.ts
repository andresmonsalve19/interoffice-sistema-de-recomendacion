import { Inject, Injectable } from '@nestjs/common';
import type { ClientePrisma, Prisma } from '@interoffice/db';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { noEncontrado, traducirErrorBd } from '../comun/bd.js';
import { rango } from '../comun/paginacion.js';
import { PRISMA } from '../configuracion.js';
import { bloquearPrecio } from './fijar-precios.js';

/** ¿De qué es el precio? Exactamente uno (CHECK de la BD). */
export type Articulo = { tipo: 'producto'; id: string } | { tipo: 'paquete'; id: string };

export interface FiltroPrecios {
  pagina: number;
  porPagina: number;
  q?: string | undefined;
  de?: 'producto' | 'paquete' | undefined;
}

const CAMPOS = {
  id: true,
  priceListId: true,
  productId: true,
  bundleId: true,
  precio: true,
  updatedAt: true,
} as const satisfies Prisma.PriceListItemSelect;

function dondeArticulo(listaId: string, articulo: Articulo): Prisma.PriceListItemWhereInput {
  return articulo.tipo === 'producto'
    ? { priceListId: listaId, productId: articulo.id }
    : { priceListId: listaId, bundleId: articulo.id };
}

/**
 * Precios de una lista (tarea 3.4, RF-A2): COP sin IVA (context/07), entero y mayor que 0. Son
 * la única fuente de los precios que ve el cliente: la IA nunca los escribe (CLAUDE.md).
 */
@Injectable()
export class PreciosService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
  ) {}

  async listar(listaId: string, filtro: FiltroPrecios) {
    await this.exigirLista(this.bd, listaId);
    const { q } = filtro;
    const texto = q ? { contains: q, mode: 'insensitive' as const } : undefined;
    const where: Prisma.PriceListItemWhereInput = {
      priceListId: listaId,
      ...(filtro.de === 'producto' ? { productId: { not: null } } : {}),
      ...(filtro.de === 'paquete' ? { bundleId: { not: null } } : {}),
      ...(texto
        ? {
            OR: [
              { producto: { codigo: texto } },
              { producto: { referencia: texto } },
              { producto: { nombre: texto } },
              { paquete: { nombre: texto } },
            ],
          }
        : {}),
    };
    const filas = await this.bd.priceListItem.findMany({
      where,
      orderBy: [{ producto: { referencia: 'asc' } }, { paquete: { nombre: 'asc' } }, { id: 'asc' }],
      ...rango(filtro),
      select: {
        id: true,
        precio: true,
        updatedAt: true,
        producto: {
          select: { id: true, codigo: true, referencia: true, nombre: true, activo: true },
        },
        paquete: { select: { id: true, nombre: true } },
      },
    });
    const total = await this.bd.priceListItem.count({ where });
    return { filas, total, pagina: filtro.pagina, porPagina: filtro.porPagina };
  }

  /** Crea o cambia el precio del producto o del paquete en la lista. */
  async fijar(listaId: string, articulo: Articulo, precio: number, actor: Actor) {
    try {
      return await this.bd.$transaction(async (tx) => {
        await this.bloquearLista(tx, listaId);
        await this.exigirArticulo(tx, articulo);
        // El mismo candado que «Cambiar precios» de la ficha: la celda y el diálogo van en fila.
        await bloquearPrecio(tx, listaId, `${articulo.tipo}:${articulo.id}`);
        const antes = await tx.priceListItem.findFirst({
          where: dondeArticulo(listaId, articulo),
          select: CAMPOS,
        });
        const despues = await tx.priceListItem.upsert({
          where:
            articulo.tipo === 'producto'
              ? { priceListId_productId: { priceListId: listaId, productId: articulo.id } }
              : { priceListId_bundleId: { priceListId: listaId, bundleId: articulo.id } },
          create: {
            priceListId: listaId,
            precio,
            ...(articulo.tipo === 'producto'
              ? { productId: articulo.id }
              : { bundleId: articulo.id }),
          },
          update: { precio },
          select: CAMPOS,
        });
        await this.auditoria.registrarCambio(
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
        return despues;
      });
    } catch (error) {
      // El producto o el paquete se borró mientras tanto (llave foránea).
      traducirErrorBd(error, { enUso: 'El artículo ya no existe.' });
    }
  }

  /** Quita el precio: el artículo deja de venderse con esa lista. */
  async quitar(listaId: string, articulo: Articulo, actor: Actor) {
    await this.bd.$transaction(async (tx) => {
      await this.bloquearLista(tx, listaId);
      const antes = await tx.priceListItem.findFirst({
        where: dondeArticulo(listaId, articulo),
        select: CAMPOS,
      });
      if (!antes) throw noEncontrado('Ese artículo no tiene precio en la lista.');
      await tx.priceListItem.delete({ where: { id: antes.id } });
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'precio.quitado',
          entidad: 'PriceListItem',
          entidadId: antes.id,
          antes,
          despues: null,
        },
        tx,
      );
    });
  }

  /**
   * Comparte la fila de la lista hasta el final de la transacción: una importación de esa lista
   * la bloquea para escribir (ADR-009), así que un precio no cambia a la mitad de una importación
   * ni se pierde bajo ella.
   */
  private async bloquearLista(tx: Pick<ClientePrisma, '$queryRaw'>, id: string) {
    const filas = await tx.$queryRaw<{ id: string }[]>`
      SELECT id::text FROM "PriceList" WHERE id = ${id}::uuid FOR SHARE`;
    if (filas.length === 0) throw noEncontrado('La lista de precios no existe.');
  }

  private async exigirLista(bd: Pick<ClientePrisma, 'priceList'>, id: string) {
    const lista = await bd.priceList.findUnique({ where: { id }, select: { id: true } });
    if (!lista) throw noEncontrado('La lista de precios no existe.');
  }

  private async exigirArticulo(
    bd: Pick<ClientePrisma, 'product' | 'productBundle'>,
    articulo: Articulo,
  ) {
    const existe =
      articulo.tipo === 'producto'
        ? await bd.product.findUnique({ where: { id: articulo.id }, select: { id: true } })
        : await bd.productBundle.findUnique({ where: { id: articulo.id }, select: { id: true } });
    if (!existe) {
      throw noEncontrado(
        articulo.tipo === 'producto' ? 'El producto no existe.' : 'El paquete no existe.',
      );
    }
  }
}
