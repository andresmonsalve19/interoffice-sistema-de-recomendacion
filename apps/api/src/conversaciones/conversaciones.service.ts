import { Inject, Injectable } from '@nestjs/common';
import type { ClientePrisma, Prisma } from '@interoffice/db';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { noEncontrado } from '../comun/bd.js';
import { rango } from '../comun/paginacion.js';
import { PRISMA } from '../configuracion.js';
import { redondearUsd } from '../gasto/periodos.js';
import {
  type FiltroConversaciones,
  type FiltroCotizaciones,
  type FiltroRetroalimentacion,
  rangoDias,
} from './conversaciones.esquemas.js';

const NO_EXISTE_CONVERSACION = 'La conversación no existe.';
const NO_EXISTE_COTIZACION = 'La cotización no existe.';

/** Mensajes que se devuelven de una conversación; si hay más, se dice cuántos se omitieron. */
export const MAX_MENSAJES = 500;
/** Lo que se muestra del mensaje calificado en el listado de la retroalimentación. */
export const LARGO_EXTRACTO = 300;

const usd = (valor: Prisma.Decimal | null | undefined) =>
  valor === null || valor === undefined ? 0 : redondearUsd(Number(valor));

/** Pesos sin decimales (`BigInt` en la BD): un número de JSON los representa sin perder nada. */
const pesos = (valor: bigint) => Number(valor);

export function extracto(texto: string, largo = LARGO_EXTRACTO): string {
  return texto.length > largo ? `${texto.slice(0, largo - 1)}…` : texto;
}

const CLIENTE = { select: { id: true, nombre: true } } as const;

/** El cliente de una conversación: el de su sesión, si la sesión sigue y se identificó. */
const SESION_CLIENTE = { select: { client: CLIENTE } } as const;

function fechas(desde: string | undefined, hasta: string | undefined) {
  const rangoFechas = rangoDias(desde, hasta);
  return desde || hasta ? { createdAt: rangoFechas } : {};
}

/**
 * Conversaciones, cotizaciones y retroalimentación para el panel (tarea 4.6, RF-A9). Todo es de
 * solo lectura. Abrir una conversación queda en la auditoría (`conversacion.consultada`): el
 * texto lo escribe el cliente y puede traer datos personales (docs/03 §22).
 */
@Injectable()
export class ConversacionesService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
  ) {}

  async listarConversaciones(filtro: FiltroConversaciones) {
    const where: Prisma.ConversationWhereInput = {
      ...fechas(filtro.desde, filtro.hasta),
      ...(filtro.estado ? { estado: filtro.estado } : {}),
      ...(filtro.lista ? { priceListNumero: filtro.lista } : {}),
      ...(filtro.retro ? { feedback: { some: { valor: filtro.retro } } } : {}),
      ...(filtro.clienteId ? { sesion: { clientId: filtro.clienteId } } : {}),
    };
    const filas = await this.bd.conversation.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...rango(filtro),
      select: {
        id: true,
        createdAt: true,
        updatedAt: true,
        estado: true,
        priceListNumero: true,
        puntaje: true,
        sesion: SESION_CLIENTE,
        _count: { select: { mensajes: true, cotizaciones: true } },
      },
    });
    const total = await this.bd.conversation.count({ where });
    const ids = filas.map((fila) => fila.id);
    const [calificaciones, usos] = ids.length
      ? await Promise.all([
          this.bd.feedback.groupBy({
            by: ['conversationId', 'valor'],
            where: { conversationId: { in: ids } },
            _count: { _all: true },
          }),
          this.bd.usageEvent.groupBy({
            by: ['conversationId'],
            where: { conversationId: { in: ids } },
            _sum: { costoUsd: true },
          }),
        ])
      : [[], []];
    const contar = (id: string, valor: 'UP' | 'DOWN') =>
      calificaciones.find((c) => c.conversationId === id && c.valor === valor)?._count._all ?? 0;
    return {
      filas: filas.map(({ sesion, _count, puntaje, priceListNumero, ...fila }) => ({
        ...fila,
        lista: priceListNumero,
        puntaje: puntaje === null ? null : Number(puntaje),
        cliente: sesion?.client ?? null,
        mensajes: _count.mensajes,
        cotizaciones: _count.cotizaciones,
        positivas: contar(fila.id, 'UP'),
        negativas: contar(fila.id, 'DOWN'),
        costoUsd: usd(usos.find((u) => u.conversationId === fila.id)?._sum.costoUsd),
      })),
      total,
      pagina: filtro.pagina,
      porPagina: filtro.porPagina,
    };
  }

  /** El detalle de una conversación. Queda en la auditoría antes de responder. */
  async conversacion(id: string, actor: Actor) {
    const conversacion = await this.bd.conversation.findUnique({
      where: { id },
      select: {
        id: true,
        createdAt: true,
        updatedAt: true,
        estado: true,
        priceListNumero: true,
        resumen: true,
        puntaje: true,
        sesion: SESION_CLIENTE,
        _count: { select: { mensajes: true } },
      },
    });
    if (!conversacion) throw noEncontrado(NO_EXISTE_CONVERSACION);
    await this.auditoria.registrarCambio({
      actorId: actor.actorId,
      accion: 'conversacion.consultada',
      entidad: 'Conversation',
      entidadId: id,
      antes: null,
      despues: null,
      ip: actor.ip,
    });
    const [mensajes, recomendaciones, cotizaciones, calificaciones, usos] = await Promise.all([
      this.bd.message.findMany({
        where: { conversationId: id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: MAX_MENSAJES,
        // `toolCalls` no se devuelve: su forma la define la capa de IA (fase 5).
        select: {
          id: true,
          rol: true,
          contenido: true,
          tokensIn: true,
          tokensOut: true,
          createdAt: true,
        },
      }),
      this.bd.recommendation.findMany({
        where: { conversationId: id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          motivo: true,
          aceptada: true,
          createdAt: true,
          producto: { select: { id: true, codigo: true, referencia: true, nombre: true } },
        },
      }),
      this.bd.quote.findMany({
        where: { conversationId: id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, numero: true, createdAt: true, total: true },
      }),
      this.bd.feedback.findMany({
        where: { conversationId: id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, valor: true, comentario: true, messageId: true, createdAt: true },
      }),
      this.bd.usageEvent.groupBy({
        by: ['agente'],
        where: { conversationId: id },
        _count: { _all: true },
        _sum: { tokensIn: true, tokensOut: true, costoUsd: true },
        orderBy: { agente: 'asc' },
      }),
    ]);
    const { sesion, _count, puntaje, priceListNumero, ...resto } = conversacion;
    const porAgente = usos.map((uso) => ({
      agente: uso.agente,
      llamadas: uso._count._all,
      tokensIn: uso._sum.tokensIn ?? 0,
      tokensOut: uso._sum.tokensOut ?? 0,
      costoUsd: usd(uso._sum.costoUsd),
    }));
    return {
      ...resto,
      lista: priceListNumero,
      puntaje: puntaje === null ? null : Number(puntaje),
      cliente: sesion?.client ?? null,
      mensajes,
      mensajesOmitidos: Math.max(0, _count.mensajes - mensajes.length),
      recomendaciones,
      cotizaciones: cotizaciones.map(({ total, ...cotizacion }) => ({
        ...cotizacion,
        total: pesos(total),
      })),
      retroalimentacion: calificaciones,
      uso: {
        porAgente,
        costoUsd: redondearUsd(porAgente.reduce((suma, uso) => suma + uso.costoUsd, 0)),
        llamadas: porAgente.reduce((suma, uso) => suma + uso.llamadas, 0),
      },
    };
  }

  async listarCotizaciones(filtro: FiltroCotizaciones) {
    const where: Prisma.QuoteWhereInput = {
      ...fechas(filtro.desde, filtro.hasta),
      ...(filtro.numero ? { numero: filtro.numero } : {}),
      ...(filtro.lista ? { priceListNumero: filtro.lista } : {}),
      ...(filtro.clienteId ? { clientId: filtro.clienteId } : {}),
      ...(filtro.conversacionId ? { conversationId: filtro.conversacionId } : {}),
    };
    const filas = await this.bd.quote.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...rango(filtro),
      select: {
        id: true,
        numero: true,
        createdAt: true,
        conversationId: true,
        priceListNumero: true,
        subtotal: true,
        iva: true,
        total: true,
        enviadaA: true,
        cliente: CLIENTE,
        _count: { select: { items: true } },
      },
    });
    const total = await this.bd.quote.count({ where });
    return {
      filas: filas.map(
        ({ conversationId, priceListNumero, enviadaA, _count, subtotal, iva, ...fila }) => ({
          ...fila,
          conversacionId: conversationId,
          lista: priceListNumero,
          subtotal: pesos(subtotal),
          iva: pesos(iva),
          total: pesos(fila.total),
          items: _count.items,
          // El listado no repite los correos: dice si se envió y a cuántos.
          envios: enviadaA.length,
        }),
      ),
      total,
      pagina: filtro.pagina,
      porPagina: filtro.porPagina,
    };
  }

  async cotizacion(id: string) {
    const cotizacion = await this.bd.quote.findUnique({
      where: { id },
      select: {
        id: true,
        numero: true,
        createdAt: true,
        conversationId: true,
        priceListNumero: true,
        ivaPorcentaje: true,
        subtotal: true,
        iva: true,
        total: true,
        pdfPath: true,
        enviadaA: true,
        cliente: CLIENTE,
        items: {
          orderBy: { id: 'asc' },
          select: {
            id: true,
            codigo: true,
            referencia: true,
            descripcion: true,
            cantidad: true,
            precioUnit: true,
            productId: true,
          },
        },
      },
    });
    if (!cotizacion) throw noEncontrado(NO_EXISTE_COTIZACION);
    const { conversationId, priceListNumero, pdfPath, subtotal, iva, total, items, ...resto } =
      cotizacion;
    return {
      ...resto,
      conversacionId: conversationId,
      lista: priceListNumero,
      // La ruta del PDF es interna: se dice solo si existe (la descarga llega con la fase 6).
      tienePdf: pdfPath !== null,
      subtotal: pesos(subtotal),
      iva: pesos(iva),
      total: pesos(total),
      items: items.map(({ productId, ...item }) => ({
        ...item,
        productoId: productId,
        totalLinea: item.cantidad * item.precioUnit,
      })),
    };
  }

  async listarRetroalimentacion(filtro: FiltroRetroalimentacion) {
    const base: Prisma.FeedbackWhereInput = {
      ...fechas(filtro.desde, filtro.hasta),
      ...(filtro.conComentario === undefined
        ? {}
        : filtro.conComentario
          ? { comentario: { not: null } }
          : { comentario: null }),
    };
    const where: Prisma.FeedbackWhereInput = {
      ...base,
      ...(filtro.valor ? { valor: filtro.valor } : {}),
    };
    const filas = await this.bd.feedback.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...rango(filtro),
      select: {
        id: true,
        valor: true,
        comentario: true,
        createdAt: true,
        conversationId: true,
        mensaje: { select: { id: true, rol: true, contenido: true } },
      },
    });
    const [total, conteo] = await Promise.all([
      this.bd.feedback.count({ where }),
      // Positivas y negativas con los mismos filtros, salvo el del valor: la proporción.
      this.bd.feedback.groupBy({ by: ['valor'], where: base, _count: { _all: true } }),
    ]);
    const de = (valor: 'UP' | 'DOWN') => conteo.find((c) => c.valor === valor)?._count._all ?? 0;
    return {
      filas: filas.map(({ conversationId, mensaje, ...fila }) => ({
        ...fila,
        conversacionId: conversationId,
        mensaje: mensaje
          ? { id: mensaje.id, rol: mensaje.rol, extracto: extracto(mensaje.contenido) }
          : null,
      })),
      total,
      pagina: filtro.pagina,
      porPagina: filtro.porPagina,
      resumen: { positivas: de('UP'), negativas: de('DOWN') },
    };
  }
}
