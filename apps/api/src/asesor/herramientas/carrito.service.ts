import { Inject, Injectable } from '@nestjs/common';
import {
  type EntradaAgregarACotizacion,
  ErrorDeHerramienta,
  type EstadoProducto,
  type LineaCarrito,
  type MotivoLineaSujeta,
  type ResultadoCarrito,
} from '@interoffice/ai';
import type { OrigenEventoCarrito, Prisma } from '@interoffice/db';
import { MAX_UNIDADES_LINEA, TOPE_EVENTOS_CARRITO_DIA } from '@interoffice/shared';
import type { ClientePrisma } from '@interoffice/db';
import { AjustesService } from '../../ajustes/ajustes.service.js';
import { PRISMA, RELOJ, type Reloj } from '../../configuracion.js';
import { vinculoDeSeguimiento } from '../../datos-tablero/seguimiento.js';
import { Limitador, type Regla } from '../../identificacion/limitador.js';
import { IP_EVALUACION } from '../sesion-evaluacion.js';
import { PreciosClienteService } from '../../precios/precios-cliente.service.js';
import type { SesionValidada } from '../../sesion-cliente/sesion-cliente.service.js';
import { COTIZABLES, estadoDePaquete, PAQUETE_VIGENTE } from './catalogo-asesor.service.js';
import { fechaVisible } from './texto.js';

export const MENSAJE_SESION_VENCIDA =
  'La sesión del cliente terminó o cambió. Pídale que se identifique de nuevo; no muestre ' +
  'precios ni agregue nada hasta entonces.';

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

/** Del más grave al más leve: el de un paquete es el más grave de sus productos. */
const GRAVEDAD: readonly MotivoLineaSujeta[] = ['AGOTADO', 'PROXIMAMENTE', 'SOBRE_STOCK'];

/**
 * Por qué comercial confirma la línea: ya no se puede cotizar, o pide más de lo que hay (sin
 * decir cuánto). `null` si no hace falta.
 */
function motivoDe(item: ItemConStock, cantidad: number): MotivoLineaSujeta | null {
  if (item.estado === 'AGOTADO' || item.estado === 'PROXIMAMENTE') return item.estado;
  if (!COTIZABLES.includes(item.estado)) return 'AGOTADO';
  return item.stock !== null && cantidad > item.stock ? 'SOBRE_STOCK' : null;
}

function masGrave(motivos: readonly (MotivoLineaSujeta | null)[]): MotivoLineaSujeta | null {
  return GRAVEDAD.find((m) => motivos.includes(m)) ?? null;
}

/**
 * Líneas que ya no se muestran (producto desactivado, paquete sin productos o con uno
 * desactivado): se borran antes de contar el tope, para que no ocupen cupo sin verse.
 */
const LINEA_OCULTA = {
  OR: [
    { producto: { activo: false } },
    { paquete: { items: { none: {} } } },
    { paquete: { items: { some: { producto: { activo: false } } } } },
  ],
} satisfies Prisma.CartItemWhereInput;

/**
 * Cambios del carrito que se guardan por sesión en 24 horas (ADR-043): una sola cuenta no agota
 * el tope de todos ni deja sin datos al tablero. Pasado, el carrito sigue; solo no se guarda.
 */
export const REGLA_EVENTOS_CARRITO_SESION = {
  nombre: 'evento-carrito-sesion',
  max: 300,
  ventanaMs: 24 * 60 * 60_000,
  mensaje: '',
  silenciosa: true,
} as const satisfies Regla;

/** Quién cambió el carrito y, si fue Offi, en qué conversación. */
interface QuienCambia {
  origen: OrigenEventoCarrito;
  conversacionId?: string;
  ahora: Date;
  /** Anota el cambio en el cupo de la sesión; `false` si ya estaba lleno. */
  cupoSesion: (tx: Prisma.TransactionClient) => Promise<boolean>;
}

/**
 * Deja el cambio en el historial del carrito (etapa 8, ADR-043), en la misma transacción que lo
 * hace y con la fila de la sesión tomada: así el antes y el después son los reales. El cliente y
 * la conversación van solo si su autorización de datos lo cubre (`vinculoDeSeguimiento`). Sin
 * cambio de unidades no hay evento, y pasado el tope de 24 horas tampoco (un abuso no llena el
 * disco; el carrito sigue funcionando).
 */
async function registrarEvento(
  tx: Prisma.TransactionClient,
  sesion: SesionValidada,
  articulo: { productId: string } | { bundleId: string },
  antes: number,
  despues: number,
  quien: QuienCambia,
) {
  if (antes === despues) return;
  // Las corridas del set dorado y del optimizador no son clientes: no van al tablero.
  const deSesion = await tx.clientSession.findUnique({
    where: { id: sesion.id },
    select: { ipHash: true },
  });
  if (deSesion?.ipHash === IP_EVALUACION) return;
  // La primera vez que agrega algo: el paso «Agregan al carrito» del embudo (ADR-044). Antes de
  // los topes: el embudo cuenta sesiones, no cambios.
  if (antes === 0) {
    await tx.clientSession.updateMany({
      where: { id: sesion.id, carritoAt: null },
      data: { carritoAt: quien.ahora },
    });
  }
  const desde = new Date(quien.ahora.getTime() - 24 * 60 * 60_000);
  const recientes = await tx.cartEvent.count({ where: { createdAt: { gt: desde } } });
  if (recientes >= TOPE_EVENTOS_CARRITO_DIA) return;
  if (!(await quien.cupoSesion(tx))) return;
  const vinculo = await vinculoDeSeguimiento(tx, sesion, quien.conversacionId);
  await tx.cartEvent.create({
    data: {
      ...articulo,
      ...vinculo,
      tipo: antes === 0 ? 'AGREGAR' : despues === 0 ? 'QUITAR' : 'CANTIDAD',
      origen: quien.origen,
      cantidadAntes: antes,
      cantidadDespues: despues,
    },
  });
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
    @Inject(PreciosClienteService) private readonly precios: PreciosClienteService,
    @Inject(AjustesService) private readonly ajustes: Pick<AjustesService, 'leer'>,
    @Inject(Limitador) private readonly limitador: Pick<Limitador, 'estado' | 'anotar'>,
  ) {}

  /**
   * Deja `cantidad` unidades del producto o paquete (0 lo quita). Solo entra lo que se puede
   * cotizar (DISPONIBLE o NO_APLICA, context/09) y tiene precio en la lista de la sesión.
   *
   * Con `modo: 'sumar'`, `cantidad` se suma a lo que ya hay (sin pasar del tope de la línea):
   * así el botón «Agregar» de la web no pisa lo que el asesor cambió entre tanto. `origen` dice
   * quién lo cambió, para el historial del carrito: el cliente en la web u Offi (con la
   * conversación del turno).
   */
  async fijar(
    sesion: SesionValidada,
    entrada: EntradaAgregarACotizacion,
    origen: OrigenEventoCarrito,
    modo: 'fijar' | 'sumar' = 'fijar',
    conversacionId?: string,
  ): Promise<ResultadoCarrito> {
    const quien = (): QuienCambia => ({
      origen,
      ahora: new Date(this.reloj()),
      cupoSesion: async (tx) => {
        const regla = REGLA_EVENTOS_CARRITO_SESION;
        if ((await this.limitador.estado(regla, sesion.id, tx)).llena) return false;
        await this.limitador.anotar(regla, sesion.id, tx);
        return true;
      },
      ...(conversacionId === undefined ? {} : { conversacionId }),
    });
    const articulo = entrada.productoId
      ? { productId: entrada.productoId }
      : { bundleId: entrada.paqueteId ?? '' };
    const id = entrada.productoId ?? entrada.paqueteId ?? '';

    if (entrada.cantidad === 0 && modo === 'fijar') {
      await this.bd.$transaction(async (tx) => {
        // En fila con los demás cambios del carrito de la sesión: el «antes» es el real.
        await tx.$queryRaw`SELECT 1 FROM "ClientSession" WHERE "id" = ${sesion.id}::uuid FOR UPDATE`;
        const quitadas = await tx.cartItem.findMany({
          where: { sessionId: sesion.id, ...articulo },
          select: { id: true, cantidad: true },
        });
        if (quitadas.length === 0) return;
        const { count } = await tx.cartItem.deleteMany({
          where: { id: { in: quitadas.map((q) => q.id) } },
        });
        // Otra solicitud pudo quitarla entre tanto: solo cuenta quien la quitó.
        if (count === 0) return;
        const antes = quitadas.reduce((suma, q) => suma + q.cantidad, 0);
        await registrarEvento(tx, sesion, articulo, antes, 0, quien());
      });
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
              AND: [
                { items: { some: { productId: entrada.productoId } } },
                // Solo los que se pueden cotizar hoy: sugerir uno agotado lo haría rechazar.
                { items: { none: { producto: { estado: { in: ['AGOTADO', 'PROXIMAMENTE'] } } } } },
              ],
              precios: { some: { priceListId: sesion.priceListId } },
            },
            select: { id: true, nombre: true },
            orderBy: [{ nombre: 'asc' }, { id: 'asc' }],
            take: LIMITES_CARRITO.paquetesSugeridos,
          })
        : [];
      return { ok: false, motivo: 'SIN_PRECIO', paquetes };
    }

    // El máximo por línea de Configuración (ADR-042; nunca más que MAX_UNIDADES_LINEA).
    const { maxUnidadesLinea } = await this.ajustes.leer('cotizacion');
    const tope = Math.min(maxUnidadesLinea, MAX_UNIDADES_LINEA);
    const pedida = Math.min(entrada.cantidad, tope);
    const lleno = await this.bd.$transaction(async (tx) => {
      // Los cambios del carrito de una sesión van en fila: así el tope no se pasa en paralelo.
      // Y solo si la sesión sigue viva y con la misma lista (ADR-011): el admin pudo cerrarla.
      const viva = await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM "ClientSession"
        WHERE "id" = ${sesion.id}::uuid AND "revokedAt" IS NULL
          AND "expiresAt" > ${new Date(this.reloj())} AND "priceListId" = ${sesion.priceListId}::uuid
        FOR UPDATE`;
      if (viva.length === 0) throw new ErrorDeHerramienta('SESION_VENCIDA', MENSAJE_SESION_VENCIDA);
      const existente = await tx.cartItem.findFirst({
        where: { sessionId: sesion.id, ...articulo },
        select: { id: true, cantidad: true },
      });
      if (existente) {
        const cantidad = modo === 'sumar' ? Math.min(existente.cantidad + pedida, tope) : pedida;
        await tx.cartItem.update({ where: { id: existente.id }, data: { cantidad } });
        await registrarEvento(tx, sesion, articulo, existente.cantidad, cantidad, quien());
        return false;
      }
      await tx.cartItem.deleteMany({ where: { sessionId: sesion.id, ...LINEA_OCULTA } });
      const lineas = await tx.cartItem.count({ where: { sessionId: sesion.id } });
      if (lineas >= LIMITES_CARRITO.lineas) return true;
      await tx.cartItem.create({
        data: { sessionId: sesion.id, ...articulo, cantidad: pedida },
      });
      await registrarEvento(tx, sesion, articulo, 0, pedida, quien());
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

  /**
   * Las líneas vigentes de la sesión, en el orden en que entraron. Sin precios ni stock. `bd` es
   * la transacción de quien llama (la cotización lee dentro de la suya, ADR-023).
   */
  async lineas(
    sesionId: string,
    bd: Pick<ClientePrisma, 'cartItem'> = this.bd,
  ): Promise<LineaCarrito[]> {
    const conStock = { select: { activo: true, estado: true, stock: true } } as const;
    const filas = await bd.cartItem.findMany({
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
        const motivo = motivoDe(producto, cantidad);
        return [
          {
            id: producto.id,
            tipo: 'producto',
            referencia: producto.referencia,
            nombre: producto.nombre,
            cantidad,
            sujetaAConfirmacion: motivo !== null,
            motivo,
          },
        ];
      }
      if (!paquete || paquete.items.length === 0) return [];
      if (paquete.items.some((i) => !i.producto.activo)) return [];
      const motivo = masGrave(paquete.items.map((i) => motivoDe(i.producto, cantidad)));
      return [
        {
          id: paquete.id,
          tipo: 'paquete',
          referencia: paquete.clave,
          nombre: paquete.nombre,
          cantidad,
          sujetaAConfirmacion: motivo !== null,
          motivo,
        },
      ];
    });
  }
}
