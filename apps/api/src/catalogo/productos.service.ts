import { Inject, Injectable } from '@nestjs/common';
import type { ClientePrisma, Prisma } from '@interoffice/db';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { noEncontrado, traducirErrorBd } from '../comun/bd.js';
import { ErrorApi } from '../comun/error-api.js';
import { definidos } from '../comun/esquemas.js';
import { type Pagina, type Paginacion, rango } from '../comun/paginacion.js';
import { PRISMA } from '../configuracion.js';
import { ImagenesService } from './imagenes.service.js';
import type {
  FiltroProductos,
  Inventario,
  ProductoEdicion,
  ProductoNuevo,
} from './productos.esquemas.js';

const NO_EXISTE = 'El producto no existe.';
const DUPLICADO = 'Ya existe un producto con ese código y referencia.';

/** La categoría elegida debe existir: 400 sobre el campo, no un error de la BD. */
async function exigirCategoria(tx: Pick<ClientePrisma, 'category'>, id: string | undefined) {
  if (id === undefined) return;
  const existe = await tx.category.findUnique({ where: { id }, select: { id: true } });
  if (!existe) {
    throw new ErrorApi(400, 'entrada_invalida', 'Revise los datos enviados.', [
      { campo: 'categoriaId', mensaje: 'La categoría no existe.' },
    ]);
  }
}
/** Motivo del movimiento de stock si el admin no escribe uno (context/12 B24). */
export const MOTIVO_POR_DEFECTO = 'ajuste manual';

/** Lo que se audita y se devuelve de un producto (sin `alias` ni `atributos`, que son listas). */
const CAMPOS = {
  id: true,
  codigo: true,
  referencia: true,
  nombre: true,
  familia: true,
  alias: true,
  tipo: true,
  categoryId: true,
  descripcion: true,
  atributos: true,
  estado: true,
  stock: true,
  disponibleDesde: true,
  notaStock: true,
  activo: true,
  esPrueba: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.ProductSelect;

/** Fecha `AAAA-MM-DD` a la de la BD (`@db.Date`, sin hora). */
function aFecha(texto: string | null | undefined): Date | null | undefined {
  return texto === undefined ? undefined : texto === null ? null : new Date(`${texto}T00:00:00Z`);
}

/** Para la auditoría: las listas no se auditan (cambios.ts), el resto de la fila sí. */
function sinListas<T extends { alias: unknown; atributos: unknown }>(
  fila: T,
): Omit<T, 'alias' | 'atributos'> {
  return Object.fromEntries(
    Object.entries(fila).filter(([campo]) => campo !== 'alias' && campo !== 'atributos'),
  ) as Omit<T, 'alias' | 'atributos'>;
}

/**
 * Productos del catálogo (tarea 3.4, RF-A1 y RF-A5). "Eliminar" desactiva (`activo`); borrar de
 * verdad solo se permite si el producto nunca entró a un paquete ni a una cotización
 * (context/12 B21). El stock cambia solo por `cambiarInventario`, que deja el movimiento.
 * Tras un cambio del texto, el embedding se recalcula con el comando del worker (ADR-005).
 */
@Injectable()
export class ProductosService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
    @Inject(ImagenesService) private readonly imagenes: ImagenesService,
  ) {}

  async listar(filtro: FiltroProductos) {
    const { q } = filtro;
    const where: Prisma.ProductWhereInput = {
      ...(filtro.categoriaId ? { categoryId: filtro.categoriaId } : {}),
      ...(filtro.tipo ? { tipo: filtro.tipo } : {}),
      ...(filtro.estado ? { estado: filtro.estado } : {}),
      ...(filtro.activo === undefined ? {} : { activo: filtro.activo }),
      ...(q
        ? {
            OR: [
              { codigo: { contains: q, mode: 'insensitive' } },
              { referencia: { contains: q, mode: 'insensitive' } },
              { nombre: { contains: q, mode: 'insensitive' } },
              { familia: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    // Una consulta tras otra, no en paralelo: dentro de una transacción comparten conexión.
    const filas = await this.bd.product.findMany({
      where,
      orderBy: [{ referencia: 'asc' }, { id: 'asc' }],
      ...rango(filtro),
      select: {
        id: true,
        codigo: true,
        referencia: true,
        nombre: true,
        familia: true,
        tipo: true,
        estado: true,
        stock: true,
        activo: true,
        esPrueba: true,
        categoria: { select: { id: true, nombre: true } },
        imagenes: { orderBy: { orden: 'asc' }, take: 1, select: { id: true, path: true } },
        precios: { select: { priceListId: true, precio: true } },
      },
    });
    const total = await this.bd.product.count({ where });
    return { filas, total, pagina: filtro.pagina, porPagina: filtro.porPagina };
  }

  async detalle(id: string) {
    const producto = await this.bd.product.findUnique({
      where: { id },
      select: {
        ...CAMPOS,
        categoria: { select: { id: true, nombre: true } },
        imagenes: {
          orderBy: [{ orden: 'asc' }, { id: 'asc' }],
          select: { id: true, path: true, alt: true, orden: true },
        },
        precios: {
          orderBy: { lista: { numero: 'asc' } },
          select: { precio: true, lista: { select: { id: true, numero: true, nombre: true } } },
        },
        paquetes: { select: { paquete: { select: { id: true, nombre: true } } } },
      },
    });
    if (!producto) throw noEncontrado(NO_EXISTE);
    const { paquetes, ...resto } = producto;
    return { ...resto, paquetes: paquetes.map((p) => p.paquete) };
  }

  async crear(datos: ProductoNuevo, actor: Actor) {
    const { categoriaId, disponibleDesde, notaStock, ...resto } = datos;
    try {
      return await this.bd.$transaction(async (tx) => {
        await exigirCategoria(tx, categoriaId);
        const creado = await tx.product.create({
          data: {
            ...resto,
            categoryId: categoriaId,
            disponibleDesde: aFecha(disponibleDesde) ?? null,
            notaStock: notaStock ?? null,
          },
          select: CAMPOS,
        });
        if (creado.stock) {
          await tx.stockMovement.create({
            data: {
              productId: creado.id,
              delta: creado.stock,
              motivo: 'alta del producto',
              actorId: actor.actorId,
            },
          });
        }
        await this.auditoria.registrarCambio(
          {
            ...actor,
            accion: 'producto.creado',
            entidad: 'Product',
            entidadId: creado.id,
            antes: null,
            despues: sinListas(creado),
          },
          tx,
        );
        return creado;
      });
    } catch (error) {
      traducirErrorBd(error, { duplicado: DUPLICADO });
    }
  }

  async editar(id: string, datos: ProductoEdicion, actor: Actor) {
    const { categoriaId, ...resto } = datos;
    try {
      return await this.bd.$transaction(async (tx) => {
        const antes = await tx.product.findUnique({ where: { id }, select: CAMPOS });
        if (!antes) throw noEncontrado(NO_EXISTE);
        await exigirCategoria(tx, categoriaId);
        const despues = await tx.product.update({
          where: { id },
          data: { ...definidos(resto), ...(categoriaId ? { categoryId: categoriaId } : {}) },
          select: CAMPOS,
        });
        await this.auditoria.registrarCambio(
          {
            ...actor,
            accion: 'producto.editado',
            entidad: 'Product',
            entidadId: id,
            antes: sinListas(antes),
            despues: sinListas(despues),
          },
          tx,
        );
        return despues;
      });
    } catch (error) {
      traducirErrorBd(error, { duplicado: DUPLICADO });
    }
  }

  /**
   * Fija el estado y el stock. Si cambia la cantidad, deja un movimiento con la diferencia
   * (sin inventario cuenta como 0). La fila se bloquea: dos cambios a la vez no pierden uno.
   */
  async cambiarInventario(id: string, datos: Inventario, actor: Actor) {
    return this.bd.$transaction(async (tx) => {
      const bloqueada = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Product" WHERE id = ${id}::uuid FOR UPDATE`;
      if (bloqueada.length === 0) throw noEncontrado(NO_EXISTE);
      const antes = await tx.product.findUniqueOrThrow({ where: { id }, select: CAMPOS });
      const despues = await tx.product.update({
        where: { id },
        data: {
          estado: datos.estado,
          stock: datos.stock,
          ...(datos.disponibleDesde === undefined
            ? {}
            : { disponibleDesde: aFecha(datos.disponibleDesde) ?? null }),
          ...(datos.notaStock === undefined ? {} : { notaStock: datos.notaStock }),
        },
        select: CAMPOS,
      });
      const delta = (despues.stock ?? 0) - (antes.stock ?? 0);
      if (delta !== 0) {
        await tx.stockMovement.create({
          data: {
            productId: id,
            delta,
            motivo: datos.motivo ?? MOTIVO_POR_DEFECTO,
            actorId: actor.actorId,
          },
        });
      }
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'producto.inventario',
          entidad: 'Product',
          entidadId: id,
          antes: sinListas(antes),
          despues: sinListas(despues),
        },
        tx,
      );
      return despues;
    });
  }

  async movimientos(id: string, pagina: Paginacion): Promise<Pagina<unknown>> {
    const existe = await this.bd.product.findUnique({ where: { id }, select: { id: true } });
    if (!existe) throw noEncontrado(NO_EXISTE);
    const where = { productId: id };
    const filas = await this.bd.stockMovement.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...rango(pagina),
      select: {
        id: true,
        delta: true,
        motivo: true,
        createdAt: true,
        importJobId: true,
        actor: { select: { id: true, nombre: true } },
      },
    });
    const total = await this.bd.stockMovement.count({ where });
    return { filas, total, ...pagina };
  }

  /**
   * Borrado de verdad (con reautenticación): solo si nunca entró a un paquete ni a una
   * cotización. Se van con él sus precios, imágenes, movimientos y compatibilidades.
   */
  async borrar(id: string, actor: Actor) {
    const rutas = await this.bd.$transaction(async (tx) => {
      const bloqueada = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Product" WHERE id = ${id}::uuid FOR UPDATE`;
      if (bloqueada.length === 0) throw noEncontrado(NO_EXISTE);
      const antes = await tx.product.findUniqueOrThrow({ where: { id }, select: CAMPOS });
      const usos = await tx.product.findUniqueOrThrow({
        where: { id },
        select: {
          imagenes: { select: { path: true } },
          _count: { select: { paquetes: true, itemsCotizados: true } },
        },
      });
      if (usos._count.paquetes > 0 || usos._count.itemsCotizados > 0) {
        throw new ErrorApi(
          409,
          'en_uso',
          'El producto está en un paquete o en cotizaciones: desactívelo en vez de borrarlo.',
        );
      }
      try {
        await tx.product.delete({ where: { id } });
      } catch (error) {
        traducirErrorBd(error, { enUso: 'El producto está en un paquete.' });
      }
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'producto.borrado',
          entidad: 'Product',
          entidadId: id,
          antes: sinListas(antes),
          despues: null,
        },
        tx,
      );
      return usos.imagenes.map((imagen) => imagen.path);
    });
    // Después de confirmar: si fallara el borrado en la BD, los archivos seguirían sirviendo.
    await this.imagenes.borrarArchivos(rutas);
  }
}
