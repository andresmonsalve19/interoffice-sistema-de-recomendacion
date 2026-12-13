import { Inject, Injectable } from '@nestjs/common';
import type {
  EntradaAgregarACotizacion,
  EstadoProducto,
  LineaCarrito,
  ResultadoCarrito,
} from '@interoffice/ai';
import type { ClientePrisma } from '@interoffice/db';
import { PRISMA, RELOJ, type Reloj } from '../../configuracion.js';
import { PreciosClienteService } from '../../precios/precios-cliente.service.js';
import type { SesionValidada } from '../../sesion-cliente/sesion-cliente.service.js';
import { COTIZABLES, estadoDePaquete, PAQUETE_VIGENTE } from './catalogo-asesor.service.js';
import { fechaVisible } from './texto.js';

/** Topes del carrito de una sesión (context/12 🟡, ADR-017). */
export const LIMITES_CARRITO = {
  lineas: 30,
  /** Paquetes que se sugieren cuando el producto suelto no tiene precio. */
  paquetesSugeridos: 5,
} as const;

interface ItemConStock {
  activo: boolean;
  estado: EstadoProducto;
  stock: number | null;
}

/** Comercial confirma si ya no se puede cotizar o si pide más de lo que hay (sin decir cuánto). */
function sujeta(item: ItemConStock, cantidad: number): boolean {
  return !COTIZABLES.includes(item.estado) || (item.stock !== null && cantidad > item.stock);
}

/**
 * El carrito de cotización de la sesión (tarea 5.2, ADR-017). Guarda qué y cuántas unidades,
 * nunca precios: la lista se lee de la sesión al mostrarlo y al cotizar (CLAUDE.md regla 4).
 */
@Injectable()
export class CarritoService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(RELOJ) private readonly reloj: Reloj,
    private readonly precios: PreciosClienteService,
  ) {}

  /**
   * Deja `cantidad` unidades del producto o paquete (0 lo quita). Solo entra lo que se puede
   * cotizar (DISPONIBLE o NO_APLICA, context/09) y tiene precio en la lista de la sesión.
   */
  async fijar(
    sesion: SesionValidada,
    entrada: EntradaAgregarACotizacion,
  ): Promise<ResultadoCarrito> {
    const articulo = entrada.productoId
      ? { productId: entrada.productoId }
      : { bundleId: entrada.paqueteId ?? '' };
    const id = entrada.productoId ?? entrada.paqueteId ?? '';

    if (entrada.cantidad === 0) {
      await this.bd.cartItem.deleteMany({ where: { sessionId: sesion.id, ...articulo } });
      return { ok: true, lineas: await this.lineas(sesion.id) };
    }

    const rechazo = await this.revisarEstado(entrada);
    if (rechazo) return rechazo;

    const [precio] = await this.precios.paraSesion(sesion, [id]);
    if (!precio) return { ok: false, motivo: 'NO_EXISTE' };
    if (precio.precioSinIva === null) {
      const paquetes = entrada.productoId
        ? await this.bd.productBundle.findMany({
            where: {
              ...PAQUETE_VIGENTE,
              AND: { items: { some: { productId: entrada.productoId } } },
              precios: { some: { priceListId: sesion.priceListId } },
            },
            select: { id: true, nombre: true },
            orderBy: [{ nombre: 'asc' }, { id: 'asc' }],
            take: LIMITES_CARRITO.paquetesSugeridos,
          })
        : [];
      return { ok: false, motivo: 'SIN_PRECIO', paquetes };
    }

    const lleno = await this.bd.$transaction(async (tx) => {
      // Los cambios del carrito de una sesión van en fila: así el tope no se pasa en paralelo.
      await tx.$queryRaw`SELECT 1 FROM "ClientSession" WHERE "id" = ${sesion.id}::uuid FOR UPDATE`;
      const existente = await tx.cartItem.findFirst({
        where: { sessionId: sesion.id, ...articulo },
        select: { id: true },
      });
      if (existente) {
        await tx.cartItem.update({
          where: { id: existente.id },
          data: { cantidad: entrada.cantidad },
        });
        return false;
      }
      const lineas = await tx.cartItem.count({ where: { sessionId: sesion.id } });
      if (lineas >= LIMITES_CARRITO.lineas) return true;
      await tx.cartItem.create({
        data: { sessionId: sesion.id, ...articulo, cantidad: entrada.cantidad },
      });
      return false;
    });
    if (lleno) return { ok: false, motivo: 'CARRITO_LLENO' };
    return { ok: true, lineas: await this.lineas(sesion.id) };
  }

  /** `null` si se puede cotizar; si no, el motivo (y la fecha, si se puede decir). */
  private async revisarEstado(
    entrada: EntradaAgregarACotizacion,
  ): Promise<Extract<ResultadoCarrito, { ok: false }> | null> {
    const ahora = new Date(this.reloj());
    let estado: { estado: EstadoProducto; disponibleDesde: string | null };
    if (entrada.productoId) {
      const producto = await this.bd.product.findFirst({
        where: { id: entrada.productoId, activo: true },
        select: { estado: true, disponibleDesde: true },
      });
      if (!producto) return { ok: false, motivo: 'NO_EXISTE' };
      estado = {
        estado: producto.estado,
        disponibleDesde: fechaVisible(producto.estado, producto.disponibleDesde, ahora),
      };
    } else {
      const paquete = await this.bd.productBundle.findFirst({
        where: { id: entrada.paqueteId ?? '', ...PAQUETE_VIGENTE },
        select: {
          items: { select: { producto: { select: { estado: true, disponibleDesde: true } } } },
        },
      });
      if (!paquete) return { ok: false, motivo: 'NO_EXISTE' };
      estado = estadoDePaquete(
        paquete.items.map((i) => i.producto),
        ahora,
      );
    }
    if (estado.estado === 'AGOTADO') return { ok: false, motivo: 'AGOTADO' };
    if (estado.estado === 'PROXIMAMENTE') {
      return { ok: false, motivo: 'PROXIMAMENTE', disponibleDesde: estado.disponibleDesde };
    }
    return null;
  }

  /** Las líneas vigentes de la sesión, en el orden en que entraron. Sin precios ni stock. */
  async lineas(sesionId: string): Promise<LineaCarrito[]> {
    const conStock = { select: { activo: true, estado: true, stock: true } } as const;
    const filas = await this.bd.cartItem.findMany({
      where: { sessionId: sesionId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        cantidad: true,
        producto: {
          select: {
            id: true,
            referencia: true,
            nombre: true,
            activo: true,
            estado: true,
            stock: true,
          },
        },
        paquete: {
          select: {
            id: true,
            clave: true,
            nombre: true,
            items: { select: { producto: conStock } },
          },
        },
      },
    });
    return filas.flatMap((fila): LineaCarrito[] => {
      const { cantidad, producto, paquete } = fila;
      if (producto) {
        // Un producto que el admin desactivó sale del carrito (no se puede cotizar).
        if (!producto.activo) return [];
        return [
          {
            id: producto.id,
            tipo: 'producto',
            referencia: producto.referencia,
            nombre: producto.nombre,
            cantidad,
            sujetaAConfirmacion: sujeta(producto, cantidad),
          },
        ];
      }
      if (!paquete || paquete.items.length === 0) return [];
      if (paquete.items.some((i) => !i.producto.activo)) return [];
      return [
        {
          id: paquete.id,
          tipo: 'paquete',
          referencia: paquete.clave,
          nombre: paquete.nombre,
          cantidad,
          sujetaAConfirmacion: paquete.items.some((i) => sujeta(i.producto, cantidad)),
        },
      ];
    });
  }
}
