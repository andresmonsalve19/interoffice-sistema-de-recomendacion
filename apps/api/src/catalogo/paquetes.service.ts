import { Inject, Injectable } from '@nestjs/common';
import { type ClientePrisma, clavePaquete, type Prisma } from '@interoffice/db';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { noEncontrado, traducirErrorBd } from '../comun/bd.js';
import { ErrorApi } from '../comun/error-api.js';
import { type Paginacion, rango } from '../comun/paginacion.js';
import { PRISMA } from '../configuracion.js';

const NO_EXISTE = 'El paquete no existe.';
const DUPLICADO = 'Ya existe un paquete con esos mismos productos.';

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

/** Lo que se audita: los ids de los productos, separados por comas (cambios.ts). */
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

/**
 * Paquetes: productos que se venden juntos con un solo precio (context/07). CRUD completo en el
 * admin (context/12 B23). La clave se arma con los CÓDIGOS de sus productos (ADR-003), igual
 * que en la importación (3.5): por eso todo producto de un paquete necesita código, y dos
 * paquetes no pueden tener los mismos productos. Sus precios se fijan en cada lista.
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
      traducirErrorBd(error, { duplicado: DUPLICADO });
    }
  }

  /** Cambia el nombre o los productos; con productos nuevos cambia también la clave. */
  async editar(
    id: string,
    datos: { nombre?: string | undefined; productos?: string[] | undefined },
    actor: Actor,
  ) {
    try {
      return await this.bd.$transaction(async (tx) => {
        const antes = await tx.productBundle.findUnique({ where: { id }, select: CAMPOS });
        if (!antes) throw noEncontrado(NO_EXISTE);
        // La clave primero: valida los productos antes de tocar los ítems.
        const clave = datos.productos ? await this.claveDe(tx, datos.productos) : undefined;
        if (datos.productos) {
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
        return presentar(despues);
      });
    } catch (error) {
      traducirErrorBd(error, { duplicado: DUPLICADO });
    }
  }

  /** Se van con él sus precios; las cotizaciones guardan su propia copia (QuoteItem). */
  async borrar(id: string, actor: Actor) {
    await this.bd.$transaction(async (tx) => {
      const antes = await tx.productBundle.findUnique({ where: { id }, select: CAMPOS });
      if (!antes) throw noEncontrado(NO_EXISTE);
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
    });
  }

  /** La clave del paquete; cada producto debe existir y tener código (400 si no). */
  private async claveDe(tx: Pick<ClientePrisma, 'product'>, ids: readonly string[]) {
    const productos = await tx.product.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, codigo: true },
    });
    const porId = new Map(productos.map((p) => [p.id, p.codigo]));
    const problemas = ids.flatMap((id, i) => {
      if (!porId.has(id)) return [{ campo: `productos.${i}`, mensaje: 'El producto no existe.' }];
      if (porId.get(id) === null) {
        return [
          { campo: `productos.${i}`, mensaje: 'Un producto sin código no puede ir en un paquete.' },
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
