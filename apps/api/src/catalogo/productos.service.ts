import { Inject, Injectable } from '@nestjs/common';
import { type ClientePrisma, clavePaquete, type Prisma } from '@interoffice/db';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { noEncontrado, traducirErrorBd } from '../comun/bd.js';
import { ErrorApi } from '../comun/error-api.js';
import { definidos } from '../comun/esquemas.js';
import { type Pagina, type Paginacion, rango } from '../comun/paginacion.js';
import { PRISMA } from '../configuracion.js';
import { fijarPreciosAuditados, type PrecioDeLista } from '../precios/fijar-precios.js';
import { quitarPreciosAuditados } from '../precios/quitar-precios.js';
import { ImagenesService } from './imagenes.service.js';
import type {
  FiltroProductos,
  Inventario,
  ProductoEdicion,
  ProductoNuevo,
} from './productos.esquemas.js';

/** Precios del producto con su lista, de la lista 1 en adelante. */
const PRECIOS_CON_LISTA = {
  orderBy: { lista: { numero: 'asc' } },
  select: { precio: true, lista: { select: { id: true, numero: true, nombre: true } } },
} as const satisfies Prisma.Product$preciosArgs;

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

/** Lo que se audita y se devuelve de un producto. */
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

/**
 * Para la auditoría, que guarda solo valores simples (`@interoffice/db/auditoria`): los alias y los atributos van
 * como texto. Los atributos llegan a la IA (mecanismo, brazo…), así que su cambio debe quedar.
 */
function paraAuditar<T extends { alias: string[]; atributos: Prisma.JsonValue }>(fila: T) {
  return { ...fila, alias: fila.alias.join(' | '), atributos: JSON.stringify(fila.atributos) };
}

/**
 * B26, desde el otro lado: un producto no toma el código de otro que está en un paquete (la
 * clave del paquete dejaría de identificarlo). Sin bloqueo: dos cambios exactamente a la vez
 * podrían pasar los dos: con un solo admin es improbable (pendiente en docs/03 §13).
 */
async function exigirCodigoFueraDePaquetes(
  tx: Pick<ClientePrisma, 'product'>,
  codigo: string | null,
  productoId: string,
) {
  if (codigo === null) return;
  const otro = await tx.product.findFirst({
    where: { codigo, id: { not: productoId }, paquetes: { some: {} } },
    select: { id: true },
  });
  if (otro) {
    throw new ErrorApi(
      409,
      'en_uso',
      'Otro producto con ese código está en un paquete: los paquetes se identifican por los códigos.',
    );
  }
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
        imagenes: {
          orderBy: [{ orden: 'asc' }, { id: 'asc' }],
          take: 1,
          select: { id: true, path: true },
        },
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
        precios: PRECIOS_CON_LISTA,
        paquetes: { select: { paquete: { select: { id: true, nombre: true } } } },
      },
    });
    if (!producto) throw noEncontrado(NO_EXISTE);
    const { paquetes, ...resto } = producto;
    return { ...resto, paquetes: paquetes.map((p) => p.paquete) };
  }

  async crear(datos: ProductoNuevo, actor: Actor) {
    const { categoriaId, disponibleDesde, notaStock, precios, ...resto } = datos;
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
        await exigirCodigoFueraDePaquetes(tx, creado.codigo, creado.id);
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
            despues: paraAuditar(creado),
          },
          tx,
        );
        await fijarPreciosAuditados(tx, this.auditoria, actor, creado.id, precios);
        return creado;
      });
    } catch (error) {
      traducirErrorBd(error, { duplicado: DUPLICADO, enUso: 'La categoría ya no existe.' });
    }
  }

  async editar(id: string, datos: ProductoEdicion, actor: Actor) {
    const { categoriaId, ...resto } = datos;
    try {
      return await this.bd.$transaction(async (tx) => {
        // Bloqueo de la fila: un paquete que se arme a la vez espera el código nuevo.
        const bloqueada = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "Product" WHERE id = ${id}::uuid FOR UPDATE`;
        if (bloqueada.length === 0) throw noEncontrado(NO_EXISTE);
        const antes = await tx.product.findUniqueOrThrow({ where: { id }, select: CAMPOS });
        await exigirCategoria(tx, categoriaId);
        const despues = await tx.product.update({
          where: { id },
          data: { ...definidos(resto), ...(categoriaId ? { categoryId: categoriaId } : {}) },
          select: CAMPOS,
        });
        if (despues.codigo !== antes.codigo) {
          await this.alCambiarCodigo(tx, id, despues.codigo, actor);
        }
        await this.auditoria.registrarCambio(
          {
            ...actor,
            accion: 'producto.editado',
            entidad: 'Product',
            entidadId: id,
            antes: paraAuditar(antes),
            despues: paraAuditar(despues),
          },
          tx,
        );
        return despues;
      });
    } catch (error) {
      traducirErrorBd(error, {
        duplicado: DUPLICADO,
        enUso: 'La categoría ya no existe.',
        noEncontrado: NO_EXISTE,
      });
    }
  }

  /**
   * La clave de un paquete sale de los códigos de sus productos (ADR-003): si cambia el código
   * de uno, cambia la de sus paquetes, para que la importación (3.5) los siga encontrando. En
   * un paquete, el producto no puede quedar sin código ni con uno repetido (context/12 B26).
   * El producto ya está bloqueado (FOR UPDATE); aquí se bloquean después sus paquetes: el mismo
   * orden que al editar un paquete, así los dos cambios a la vez no se bloquean entre sí.
   */
  private async alCambiarCodigo(
    tx: Pick<ClientePrisma, '$queryRaw' | 'bundleItem' | 'product' | 'productBundle' | 'auditLog'>,
    productoId: string,
    codigo: string | null,
    actor: Actor,
  ) {
    // Si un paquete cambia sus productos a la vez, se espera a que termine y luego se leen sus
    // ítems ya confirmados (otra sentencia): la clave no se arma con los productos de antes.
    await tx.$queryRaw`
      SELECT id FROM "ProductBundle"
      WHERE id IN (SELECT "bundleId" FROM "BundleItem" WHERE "productId" = ${productoId}::uuid)
      ORDER BY id FOR UPDATE`;
    const enPaquetes = await tx.bundleItem.findMany({
      where: { productId: productoId },
      orderBy: { bundleId: 'asc' },
      select: { bundleId: true },
    });
    if (enPaquetes.length === 0) {
      await exigirCodigoFueraDePaquetes(tx, codigo, productoId);
      return;
    }
    if (codigo === null) {
      throw new ErrorApi(
        409,
        'en_uso',
        'El producto está en un paquete: no puede quedar sin código.',
      );
    }
    const repetido = await tx.product.findFirst({
      where: { codigo, id: { not: productoId } },
      select: { id: true },
    });
    if (repetido) {
      throw new ErrorApi(
        409,
        'en_uso',
        'Otro producto tiene ese código y este está en un paquete: los paquetes se identifican por los códigos.',
      );
    }
    for (const { bundleId } of enPaquetes) {
      const paquete = await tx.productBundle.findUniqueOrThrow({
        where: { id: bundleId },
        select: { clave: true, items: { select: { producto: { select: { codigo: true } } } } },
      });
      const clave = clavePaquete(paquete.items.map((item) => item.producto.codigo));
      try {
        await tx.productBundle.update({ where: { id: bundleId }, data: { clave } });
      } catch (error) {
        traducirErrorBd(error, {
          duplicado: 'Con ese código, uno de sus paquetes quedaría igual a otro paquete.',
        });
      }
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'paquete.editado',
          entidad: 'ProductBundle',
          entidadId: bundleId,
          antes: { clave: paquete.clave },
          despues: { clave },
        },
        tx,
      );
    }
  }

  /**
   * Fija el estado y el stock. Si cambia la cantidad, deja un movimiento con la diferencia
   * (sin inventario cuenta como 0). La fila se bloquea: dos cambios a la vez no pierden uno.
   */
  async cambiarInventario(id: string, datos: Inventario, actor: Actor) {
    // Un cruce con otra transacción (bloqueo mutuo) es 409, como en las demás (.catch).
    return this.bd
      .$transaction(async (tx) => {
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
            antes: paraAuditar(antes),
            despues: paraAuditar(despues),
          },
          tx,
        );
        return despues;
      })
      .catch((error: unknown) => traducirErrorBd(error, {}));
  }

  /**
   * Precios del producto en varias listas a la vez («Cambiar precios» de la ficha): todos
   * quedan o ninguno, y cada uno en la auditoría con el antes y el después.
   */
  async fijarPrecios(id: string, precios: readonly PrecioDeLista[], actor: Actor) {
    try {
      return await this.bd.$transaction(async (tx) => {
        // Comparte la fila: un borrado del producto a la vez espera a que esto termine.
        const fila = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "Product" WHERE id = ${id}::uuid FOR SHARE`;
        if (fila.length === 0) throw noEncontrado(NO_EXISTE);
        await fijarPreciosAuditados(tx, this.auditoria, actor, id, precios);
        const filas = await tx.priceListItem.findMany({
          where: { productId: id },
          ...PRECIOS_CON_LISTA,
        });
        return { precios: filas };
      });
    } catch (error) {
      traducirErrorBd(error, { enUso: NO_EXISTE });
    }
  }

  /**
   * En cuántas cotizaciones y paquetes está el producto. «Eliminar» lo pregunta antes: si está
   * en alguna, ofrece ocultarlo en vez de borrarlo (la misma regla de `borrar`).
   */
  async usos(id: string) {
    const producto = await this.bd.product.findUnique({
      where: { id },
      select: { _count: { select: { paquetes: true } } },
    });
    if (!producto) throw noEncontrado(NO_EXISTE);
    const cotizaciones = await this.bd.quote.count({
      where: { items: { some: { productId: id } } },
    });
    return { cotizaciones, paquetes: producto._count.paquetes };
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
   * cotización. Se van con él sus precios (cada uno queda en la auditoría), imágenes,
   * movimientos y compatibilidades.
   */
  async borrar(id: string, actor: Actor) {
    const rutas = await this.bd
      .$transaction(async (tx) => {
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
        await quitarPreciosAuditados(tx, this.auditoria, actor, { productId: id });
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
            antes: paraAuditar(antes),
            despues: null,
          },
          tx,
        );
        return usos.imagenes.map((imagen) => imagen.path);
      })
      // Un cruce con otra transacción (bloqueo mutuo) es 409, como en las demás.
      .catch((error: unknown) => traducirErrorBd(error, {}));
    // Después de confirmar: si fallara el borrado en la BD, los archivos seguirían sirviendo.
    await this.imagenes.borrarArchivos(rutas);
  }
}
