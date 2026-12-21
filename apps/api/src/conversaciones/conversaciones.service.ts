import { Inject, Injectable } from '@nestjs/common';
import { CRITERIOS_CRITICOS, CRITERIOS_EVALUADOR, type CriterioEvaluador } from '@interoffice/ai';
import type {
  ClientePrisma,
  EstadoEnvioCotizacion,
  EstadoEvaluacion,
  EstadoVenta,
  MotivoPerdida,
  Prisma,
  ProveedorIA,
} from '@interoffice/db';
import { AjustesService } from '../ajustes/ajustes.service.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { OPCIONES_EVALUADOR_DEFECTO } from '../evaluador/evaluador.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { noEncontrado } from '../comun/bd.js';
import { ErrorApi } from '../comun/error-api.js';
import { rango } from '../comun/paginacion.js';
import { PRISMA } from '../configuracion.js';
import { redondearUsd } from '../gasto/periodos.js';
import {
  type CuerpoVenta,
  type FiltroConversaciones,
  type FiltroCotizaciones,
  type FiltroRetroalimentacion,
  rangoDias,
  SIN_MARCAR,
} from './conversaciones.esquemas.js';

const NO_EXISTE_CONVERSACION = 'La conversación no existe.';
const NO_EXISTE_COTIZACION = 'La cotización no existe.';

/**
 * Mensajes que se devuelven de una conversación: los más recientes, donde suelen estar el
 * escalamiento o la queja. Si hay más, se dice cuántos de los primeros se omitieron.
 */
export const MAX_MENSAJES = 500;
/** Recomendaciones, cotizaciones y calificaciones que se devuelven de una conversación. */
export const MAX_PARTES = 200;
/** Lo que se muestra del mensaje calificado en el listado de la retroalimentación. */
export const LARGO_EXTRACTO = 300;

const usd = (valor: Prisma.Decimal | null | undefined) =>
  valor === null || valor === undefined ? 0 : redondearUsd(Number(valor));

/** Pesos sin decimales (`BigInt` en la BD): un número de JSON los representa sin perder nada. */
const pesos = (valor: bigint) => Number(valor);

export function extracto(texto: string, largo = LARGO_EXTRACTO): string {
  return texto.length > largo ? `${texto.slice(0, largo - 1)}…` : texto;
}

const CLIENTE = { select: { id: true, nombre: true, esPrueba: true } } as const;

/** Lo que queda en la auditoría de una nota de la venta: que había texto, nunca el texto. */
export const NOTA_CON_TEXTO = 'con texto (no se guarda aquí)';
/** La nota tenía texto y se cambió por otro: tampoco se guarda ninguno de los dos. */
export const NOTA_CAMBIADA = 'texto cambiado (no se guarda aquí)';

/** La venta de una cotización, con quién la marcó (docs/11 etapa 6). */
const VENTA = {
  ventaEstado: true,
  ventaMotivo: true,
  ventaNota: true,
  ventaAt: true,
  ventaPor: { select: { nombre: true } },
} as const;

function ventaDe(fila: {
  ventaEstado: EstadoVenta | null;
  ventaMotivo: MotivoPerdida | null;
  ventaNota: string | null;
  ventaAt: Date | null;
  ventaPor: { nombre: string } | null;
}) {
  return {
    estado: fila.ventaEstado ?? SIN_MARCAR,
    motivo: fila.ventaMotivo,
    nota: fila.ventaNota,
    marcadaAt: fila.ventaAt,
    marcadaPor: fila.ventaPor?.nombre ?? null,
  };
}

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
    @Inject(AjustesService) private readonly ajustes: AjustesService,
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
        suprimidaAt: true,
        sesion: SESION_CLIENTE,
        // La calificación del evaluador (7.1): los criterios y su porqué; el error es un código.
        evaluacion: {
          select: {
            estado: true,
            intentos: true,
            error: true,
            proximoIntentoAt: true,
            calificadaAt: true,
            proveedor: true,
            modelo: true,
            motivos: true,
            entendimiento: true,
            pertinencia: true,
            completitud: true,
            exactitud: true,
            politicas: true,
            claridad: true,
            eficiencia: true,
          },
        },
        _count: {
          select: { mensajes: true, recomendaciones: true, cotizaciones: true, feedback: true },
        },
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
    const [recientes, recomendaciones, cotizaciones, calificaciones, usos] = await Promise.all([
      this.bd.message.findMany({
        where: { conversationId: id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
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
        take: MAX_PARTES,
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
        take: MAX_PARTES,
        select: { id: true, numero: true, createdAt: true, total: true },
      }),
      this.bd.feedback.findMany({
        where: { conversationId: id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: MAX_PARTES,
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
    const mensajes = recientes.reverse();
    const { sesion, _count, puntaje, priceListNumero, evaluacion, suprimidaAt, ...resto } =
      conversacion;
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
      // Suprimida, no da casos para la memoria (7.5): el panel no ofrece guardarla.
      suprimida: suprimidaAt !== null,
      // Con la compuerta apagada tampoco (Configuración, context/12 B72).
      memoriaDesdeConversacion: await this.ajustes.encendida('memoriaDesdeConversacion'),
      evaluacion: evaluacionDe(evaluacion, suprimidaAt !== null),
      mensajes,
      mensajesOmitidos: Math.max(0, _count.mensajes - mensajes.length),
      // Lo que pasó del tope de cada parte, para que el panel lo diga.
      omitidos: {
        recomendaciones: Math.max(0, _count.recomendaciones - recomendaciones.length),
        cotizaciones: Math.max(0, _count.cotizaciones - cotizaciones.length),
        retroalimentacion: Math.max(0, _count.feedback - calificaciones.length),
      },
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
      ...(filtro.venta ? { ventaEstado: filtro.venta === SIN_MARCAR ? null : filtro.venta } : {}),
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
        envioEstado: true,
        enviadaAt: true,
        ventaEstado: true,
        ventaMotivo: true,
        cliente: CLIENTE,
        _count: { select: { items: true } },
      },
    });
    const [total, sumas] = await Promise.all([
      this.bd.quote.count({ where }),
      // Unidades de cada cotización (diseño: «Ítems» suma las cantidades de sus líneas).
      filas.length === 0
        ? Promise.resolve([])
        : this.bd.quoteItem.groupBy({
            by: ['quoteId'],
            where: { quoteId: { in: filas.map((f) => f.id) } },
            _sum: { cantidad: true },
          }),
    ]);
    const unidades = new Map(sumas.map((s) => [s.quoteId, s._sum.cantidad ?? 0]));
    return {
      filas: filas.map(
        ({
          conversationId,
          priceListNumero,
          enviadaA,
          envioEstado,
          _count,
          subtotal,
          iva,
          ventaEstado,
          ventaMotivo,
          ...fila
        }) => ({
          ...fila,
          venta: { estado: ventaEstado ?? SIN_MARCAR, motivo: ventaMotivo },
          conversacionId: conversationId,
          lista: priceListNumero,
          subtotal: pesos(subtotal),
          iva: pesos(iva),
          total: pesos(fila.total),
          items: _count.items,
          unidades: unidades.get(fila.id) ?? 0,
          // El listado no repite los correos: dice a cuántos y cómo va el envío.
          destinatarios: enviadaA.length,
          envioEstado: estadoDelEnvio(enviadaA, envioEstado),
        }),
      ),
      total,
      pagina: filtro.pagina,
      porPagina: filtro.porPagina,
    };
  }

  /**
   * El detalle de una cotización. Queda en la auditoría antes de responder: trae los correos a
   * los que se envió (docs/03 §22).
   */
  async cotizacion(id: string, actor: Actor) {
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
        enviadaA: true,
        copiaA: true,
        otrosPara: true,
        cc: true,
        cco: true,
        envioEstado: true,
        enviadaAt: true,
        ...VENTA,
        cliente: CLIENTE,
        items: {
          orderBy: [{ orden: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            codigo: true,
            referencia: true,
            descripcion: true,
            cantidad: true,
            precioUnit: true,
            productId: true,
            bundleId: true,
            motivoConfirmacion: true,
          },
        },
      },
    });
    if (!cotizacion) throw noEncontrado(NO_EXISTE_COTIZACION);
    await this.auditoria.registrarCambio({
      actorId: actor.actorId,
      accion: 'cotizacion.consultada',
      entidad: 'Quote',
      entidadId: id,
      antes: null,
      despues: null,
      ip: actor.ip,
    });
    const {
      conversationId,
      priceListNumero,
      envioEstado,
      subtotal,
      iva,
      total,
      items,
      ventaEstado,
      ventaMotivo,
      ventaNota,
      ventaAt,
      ventaPor,
      ...resto
    } = cotizacion;
    return {
      ...resto,
      venta: ventaDe({ ventaEstado, ventaMotivo, ventaNota, ventaAt, ventaPor }),
      conversacionId: conversationId,
      lista: priceListNumero,
      envioEstado: estadoDelEnvio(resto.enviadaA, envioEstado),
      subtotal: pesos(subtotal),
      iva: pesos(iva),
      total: pesos(total),
      items: items.map(({ productId, bundleId, ...item }) => ({
        ...item,
        productoId: productId,
        paqueteId: bundleId,
        totalLinea: item.cantidad * item.precioUnit,
      })),
    };
  }

  /**
   * Marca cómo va la venta de una cotización (docs/11 etapa 6). Cualquier admin, sin
   * reautenticación; se puede cambiar. Cada cambio queda en la auditoría con el estado y el
   * motivo de antes y de después. **La nota no va a la auditoría** (que no se borra): la escribe
   * el admin y podría traer datos personales; solo queda si cambió. La nota se borra al suprimir
   * al cliente. Marcar lo mismo otra vez no deja fila.
   */
  async cambiarVenta(id: string, cuerpo: CuerpoVenta, actor: Actor) {
    return this.bd.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Quote" WHERE id = ${id}::uuid FOR UPDATE`;
      const antes = await tx.quote.findUnique({
        where: { id },
        select: { ...VENTA, clientId: true },
      });
      if (!antes) throw noEncontrado(NO_EXISTE_COTIZACION);
      const estado = cuerpo.estado === SIN_MARCAR ? null : cuerpo.estado;
      const motivo = cuerpo.motivo ?? null;
      const nota = cuerpo.nota ?? null;
      // Sin cliente (se suprimió, o es de antes de la contraseña) ninguna supresión futura
      // alcanzaría la nota: no se escribe una nueva.
      if (nota !== null && nota !== antes.ventaNota && antes.clientId === null) {
        throw new ErrorApi(
          409,
          'cotizacion_sin_cliente',
          'Esta cotización no tiene cliente: no se le puede escribir una nota. Elija otro motivo.',
        );
      }
      const igual =
        antes.ventaEstado === estado && antes.ventaMotivo === motivo && antes.ventaNota === nota;
      if (igual) return ventaDe(antes);
      const despues = await tx.quote.update({
        where: { id },
        data: {
          ventaEstado: estado,
          ventaMotivo: motivo,
          ventaNota: nota,
          ventaAt: estado === null ? null : new Date(),
          ventaPorId: estado === null ? null : actor.actorId,
        },
        select: VENTA,
      });
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'cotizacion.venta_cambiada',
          entidad: 'Quote',
          entidadId: id,
          // La auditoría guarda solo los campos que cambiaron. De la nota, nunca el texto.
          antes: {
            estado: antes.ventaEstado ?? SIN_MARCAR,
            motivo: antes.ventaMotivo,
            nota: antes.ventaNota === null ? null : NOTA_CON_TEXTO,
          },
          despues: {
            estado: estado ?? SIN_MARCAR,
            motivo,
            // Si solo cambió el texto, otra marca: así la fila dice que la nota cambió.
            nota:
              nota === null
                ? null
                : antes.ventaNota !== null && antes.ventaNota !== nota
                  ? NOTA_CAMBIADA
                  : NOTA_CON_TEXTO,
          },
        },
        tx,
      );
      return ventaDe(despues);
    });
  }

  /**
   * La retroalimentación, por páginas. Cada página queda en la auditoría
   * (`retroalimentacion.consultada`): los comentarios los escribe el cliente. Del mensaje
   * calificado se da un extracto solo si es del asesor; el del cliente se lee en el detalle de
   * la conversación, que también se audita (docs/03 §22).
   */
  async listarRetroalimentacion(filtro: FiltroRetroalimentacion, actor: Actor) {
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
        // Quién calificó (diseño de la etapa 6): el cliente de la sesión, si se identificó.
        conversacion: { select: { sesion: SESION_CLIENTE } },
      },
    });
    const [total, conteo] = await Promise.all([
      this.bd.feedback.count({ where }),
      // Positivas y negativas con los mismos filtros, salvo el del valor: la proporción.
      this.bd.feedback.groupBy({ by: ['valor'], where: base, _count: { _all: true } }),
    ]);
    await this.auditoria.registrarCambio({
      actorId: actor.actorId,
      accion: 'retroalimentacion.consultada',
      entidad: 'Feedback',
      entidadId: null,
      antes: null,
      despues: null,
      ip: actor.ip,
    });
    const de = (valor: 'UP' | 'DOWN') => conteo.find((c) => c.valor === valor)?._count._all ?? 0;
    return {
      filas: filas.map(({ conversationId, mensaje, conversacion, ...fila }) => ({
        ...fila,
        conversacionId: conversationId,
        cliente: conversacion.sesion?.client ?? null,
        mensaje: mensaje
          ? {
              id: mensaje.id,
              rol: mensaje.rol,
              extracto: mensaje.rol === 'ASISTENTE' ? extracto(mensaje.contenido) : null,
            }
          : null,
      })),
      total,
      pagina: filtro.pagina,
      porPagina: filtro.porPagina,
      resumen: { positivas: de('UP'), negativas: de('DOWN') },
    };
  }
}

/**
 * Cómo va el correo de la cotización: `null` si no tiene destinatarios (las de antes de la 6.3,
 * o las de un cliente suprimido), que entonces no se enviaron ni se van a enviar.
 */
function estadoDelEnvio(enviadaA: readonly string[], estado: EstadoEnvioCotizacion) {
  return enviadaA.length === 0 ? null : estado;
}

type FilaEvaluacion = {
  estado: EstadoEvaluacion;
  intentos: number;
  error: string | null;
  proximoIntentoAt: Date | null;
  calificadaAt: Date | null;
  proveedor: ProveedorIA | null;
  modelo: string | null;
  motivos: Prisma.JsonValue;
} & Record<CriterioEvaluador, number | null>;

/**
 * La calificación del evaluador para el panel: cada criterio con su puntaje y su porqué. Los
 * motivos son texto del modelo: se devuelven solo si son cadenas (al suprimir quedan en null, y
 * `motivosSuprimidos` lo dice para que el panel no lo muestre como un fallo).
 */
function evaluacionDe(fila: FilaEvaluacion | null, suprimida: boolean) {
  if (!fila) return null;
  const motivos =
    fila.motivos && typeof fila.motivos === 'object' && !Array.isArray(fila.motivos)
      ? fila.motivos
      : {};
  return {
    estado: fila.estado,
    intentos: fila.intentos,
    error: fila.error,
    proximoIntentoAt: fila.proximoIntentoAt,
    /** Los intentos que cuentan antes de esperar un mensaje nuevo (las opciones por defecto). */
    intentosMaximos: OPCIONES_EVALUADOR_DEFECTO.intentosMaximos,
    /** Suprimida: no se vuelve a calificar (la toma la excluye). */
    suprimida,
    calificadaAt: fila.calificadaAt,
    proveedor: fila.proveedor,
    modelo: fila.modelo,
    motivosSuprimidos: suprimida && fila.motivos === null,
    criterios: CRITERIOS_EVALUADOR.map((criterio) => {
      const motivo = motivos[criterio];
      return {
        criterio,
        puntaje: fila[criterio],
        motivo: typeof motivo === 'string' ? motivo : null,
        critico: (CRITERIOS_CRITICOS as readonly string[]).includes(criterio),
      };
    }),
  };
}
