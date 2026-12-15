import { Inject, Injectable } from '@nestjs/common';
import { type ClientePrisma, clavePaquete, type Prisma } from '@interoffice/db';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { noEncontrado, traducirErrorBd } from '../comun/bd.js';
import { ErrorApi } from '../comun/error-api.js';
import { type Paginacion, rango } from '../comun/paginacion.js';
import { PRISMA } from '../configuracion.js';
import { quitarPreciosAuditados } from '../precios/quitar-precios.js';

const NO_EXISTE = 'El paquete no existe.';
const DUPLICADO = 'Ya existe un paquete con esos mismos productos.';
const PRODUCTO_BORRADO = 'Uno de los productos ya no existe.';

const CAMPOS = {
  id: true,
  clave: true,
  nombre: true,
  esPrueba: true,
  items: {
    orderBy: { orden: 'asc' },
    select: {
      producto: {
        select: { id: true, codigo: true, referencia: true, nombre: true, activo: true },
      },
    },
  },
  precios: { select: { priceListId: true, precio: true } },
} as const satisfies Prisma.ProductBundleSelect;

type FilaPaquete = Prisma.ProductBundleGetPayload<{ select: typeof CAMPOS }>;

/** El paquete como lo ve el panel: los productos en su orden. */
function presentar({ items, ...paquete }: FilaPaquete) {
  return { ...paquete, productos: items.map((item) => item.producto) };
}

/** Lo que se audita: los ids de los productos, separados por comas (`@interoffice/db/auditoria`). */
function foto(paquete: FilaPaquete) {
  return {
    clave: paquete.clave,
    nombre: paquete.nombre,
    productos: paquete.items.map((item) => item.producto.id).join(','),
  };
}

export interface DatosPaquete {
  nombre: string;
  /** Ids de los productos, en el orden en que se muestran (2 o más, sin repetir). */
  productos: string[];
}

export interface FiltroPaquetes extends Paginacion {
  q?: string | undefined;
}

/** ¿Los mismos productos, en cualquier orden? */
function mismosProductos(a: readonly string[], b: readonly string[]): boolean {
  const ordenados = (ids: readonly string[]) => [...ids].sort().join(',');
  return ordenados(a) === ordenados(b);
}

/**
 * Paquetes: productos que se venden juntos con un solo precio (context/07). CRUD completo en el
 * admin (context/12 B23). La clave se arma con los CÓDIGOS de sus productos (ADR-003), igual
 * que en la importación (3.5): por eso todo producto de un paquete necesita un código que no
 * se repita en el catálogo (B26), y dos paquetes no pueden tener los mismos productos. Sus
 * precios se fijan en cada lista; si cambian sus productos, se quitan (B25).
 */
@Injectable()
export class PaquetesService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
  ) {}

  async listar(filtro: FiltroPaquetes) {
    const { q } = filtro;
    const where: Prisma.ProductBundleWhereInput = q
      ? {
          OR: [
            { nombre: { contains: q, mode: 'insensitive' } },
            { clave: { contains: q, mode: 'insensitive' } },
          ],
        }
      : {};
    const filas = await this.bd.productBundle.findMany({
      where,
      orderBy: [{ nombre: 'asc' }, { id: 'asc' }],
      ...rango(filtro),
      select: CAMPOS,
    });
    const total = await this.bd.productBundle.count({ where });
    return {
      filas: filas.map(presentar),
      total,
      pagina: filtro.pagina,
      porPagina: filtro.porPagina,
    };
  }

  async detalle(id: string) {
    const paquete = await this.bd.productBundle.findUnique({ where: { id }, select: CAMPOS });
    if (!paquete) throw noEncontrado(NO_EXISTE);
    return presentar(paquete);
  }

  async crear(datos: DatosPaquete, actor: Actor) {
    try {
      return await this.bd.$transaction(async (tx) => {
        const clave = await this.claveDe(tx, datos.productos);
        const creado = await tx.productBundle.create({
          data: {
            clave,
            nombre: datos.nombre,
            items: {
              create: datos.productos.map((productId, orden) => ({ productId, orden })),
            },
          },
          select: CAMPOS,
        });
        await this.auditoria.registrarCambio(
          {
            ...actor,
            accion: 'paquete.creado',
            entidad: 'ProductBundle',
            entidadId: creado.id,
            antes: null,
            despues: foto(creado),
          },
          tx,
        );
        return presentar(creado);
      });
    } catch (error) {
      traducirErrorBd(error, { duplicado: DUPLICADO, enUso: PRODUCTO_BORRADO });
    }
  }

  /**
   * Cambia el nombre o los productos; con productos nuevos cambia también la clave y se quitan
   * sus precios en todas las listas (context/12 B25): el precio era de otra composición y el
   * paquete no se ofrece hasta que el admin le ponga el nuevo. Solo cambiar el orden no los toca.
   */
  async editar(
    id: string,
    datos: { nombre?: string | undefined; productos?: string[] | undefined },
    actor: Actor,
  ) {
    try {
      return await this.bd.$transaction(async (tx) => {
        // Siempre en este orden, como al cambiar el código de un producto (productos.service):
        // primero los productos (FOR SHARE en claveDe), luego el paquete (FOR UPDATE). En orden
        // inverso, los dos cambios a la vez se bloquearían entre sí (revisión de la 3.4). La
        // clave, además, valida los productos antes de tocar los ítems.
        const clave = datos.productos ? await this.claveDe(tx, datos.productos) : undefined;
        // Dos cambios de productos a la vez no mezclan sus ítems.
        const bloqueado = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "ProductBundle" WHERE id = ${id}::uuid FOR UPDATE`;
        if (bloqueado.length === 0) throw noEncontrado(NO_EXISTE);
        const antes = await tx.productBundle.findUniqueOrThrow({ where: { id }, select: CAMPOS });
        let preciosQuitados = 0;
        if (datos.productos) {
          const previos = antes.items.map((item) => item.producto.id);
          if (!mismosProductos(previos, datos.productos)) {
            preciosQuitados = await quitarPreciosAuditados(tx, this.auditoria, actor, {
              bundleId: id,
            });
          }
          await tx.bundleItem.deleteMany({ where: { bundleId: id } });
          await tx.bundleItem.createMany({
            data: datos.productos.map((productId, orden) => ({ bundleId: id, productId, orden })),
          });
        }
        const despues = await tx.productBundle.update({
          where: { id },
          data: {
            ...(datos.nombre === undefined ? {} : { nombre: datos.nombre }),
            ...(clave === undefined ? {} : { clave }),
          },
          select: CAMPOS,
        });
        await this.auditoria.registrarCambio(
          {
            ...actor,
            accion: 'paquete.editado',
            entidad: 'ProductBundle',
            entidadId: id,
            antes: foto(antes),
            despues: foto(despues),
          },
          tx,
        );
        return { ...presentar(despues), preciosQuitados };
      });
    } catch (error) {
      traducirErrorBd(error, { duplicado: DUPLICADO, enUso: PRODUCTO_BORRADO });
    }
  }

  /**
   * Con reautenticación (se lleva sus precios en todas las listas, cada uno queda en la
   * auditoría). Las cotizaciones guardan su propia copia (QuoteItem).
   */
  async borrar(id: string, actor: Actor) {
    await this.bd
      .$transaction(async (tx) => {
        const bloqueado = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "ProductBundle" WHERE id = ${id}::uuid FOR UPDATE`;
        if (bloqueado.length === 0) throw noEncontrado(NO_EXISTE);
        const antes = await tx.productBundle.findUniqueOrThrow({ where: { id }, select: CAMPOS });
        await quitarPreciosAuditados(tx, this.auditoria, actor, { bundleId: id });
        await tx.productBundle.delete({ where: { id } });
        await this.auditoria.registrarCambio(
          {
            ...actor,
            accion: 'paquete.borrado',
            entidad: 'ProductBundle',
            entidadId: id,
            antes: foto(antes),
            despues: null,
          },
          tx,
        );
      })
      // Un cruce con otra transacción (bloqueo mutuo) es 409, como en las demás.
      .catch((error: unknown) => traducirErrorBd(error, {}));
  }

  /**
   * La clave del paquete. Cada producto debe existir y tener un código que no se repita en el
   * catálogo (400 si no). Los productos quedan bloqueados para compartir (FOR SHARE) hasta el
   * final: si alguien les cambia el código a la vez, uno espera al otro y la clave no queda vieja.
   */
  private async claveDe(tx: Pick<ClientePrisma, '$queryRaw'>, ids: readonly string[]) {
    const productos = await tx.$queryRaw<{ id: string; codigo: string | null }[]>`
      SELECT id::text AS id, codigo FROM "Product" WHERE id = ANY(${[...ids]}::uuid[]) FOR SHARE`;
    const porId = new Map(productos.map((p) => [p.id, p.codigo]));
    const codigos = productos.flatMap((p) => (p.codigo === null ? [] : [p.codigo]));
    const repetidos = new Set(
      codigos.length === 0
        ? []
        : (
            await tx.$queryRaw<{ codigo: string }[]>`
              SELECT codigo FROM "Product" WHERE codigo = ANY(${codigos}::text[])
              GROUP BY codigo HAVING count(*) > 1`
          ).map((fila) => fila.codigo),
    );
    const problemas = ids.flatMap((id, i) => {
      const campo = `productos.${i}`;
      if (!porId.has(id)) return [{ campo, mensaje: 'El producto no existe.' }];
      const codigo = porId.get(id) ?? null;
      if (codigo === null) {
        return [{ campo, mensaje: 'Un producto sin código no puede ir en un paquete.' }];
      }
      if (repetidos.has(codigo)) {
        return [
          {
            campo,
            mensaje:
              'Otro producto tiene el mismo código: corríjalo antes de usarlo en un paquete.',
          },
        ];
      }
      return [];
    });
    if (problemas.length > 0) {
      throw new ErrorApi(400, 'entrada_invalida', 'Revise los productos del paquete.', problemas);
    }
    return clavePaquete(ids.map((id) => porId.get(id) ?? null));
  }
}
