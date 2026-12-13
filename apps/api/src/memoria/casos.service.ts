import { Inject, Injectable } from '@nestjs/common';
import { pareceInyeccion, revisarSalida } from '@interoffice/ai';
import { type ClientePrisma, type EstadoCaso, insertarCaso } from '@interoffice/db';
import { crearOcultador } from '../asesor/chat/ocultador.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { noEncontrado } from '../comun/bd.js';
import { ErrorApi, ErrorNoDisponible } from '../comun/error-api.js';
import { uuid7 } from '../comun/uuid7.js';
import { PRISMA } from '../configuracion.js';
import { bloquearAgente } from '../ia/candado.js';
import { GatewayIaService } from '../ia/gateway.service.js';

/** Valores provisionales (context/12 B72). */
export const LIMITES_CASOS = {
  consulta: { minimo: 10, maximo: 600 },
  respuesta: { minimo: 20, maximo: 1500 },
  /** Casos activos a la vez: cada uno se compara en cada turno. */
  activos: 200,
  porPagina: 25,
} as const;

const NO_EXISTE = 'El caso no existe.';
const NO_EXISTE_CONVERSACION = 'La conversación no existe o el cliente pidió suprimir sus datos.';

/** Espacios repetidos fuera: el ocultador los deja al quitar un dato, y no es un cambio. */
const compacto = (texto: string) =>
  texto
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();

export interface CasoEntrada {
  conversacionId?: string | undefined;
  consulta: string;
  respuesta: string;
}

/**
 * Los casos exitosos desde el panel (tarea 7.5, ADR-029): el admin los escribe o los revisa a
 * partir de una conversación, y los retira. No se editan. El texto llega al asesor como ejemplo y
 * va al proveedor: sin datos personales, sin precios ni promesas y sin parecer una instrucción.
 */
@Injectable()
export class CasosService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(GatewayIaService) private readonly ia: GatewayIaService,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
  ) {}

  async listar(filtro: { estado?: EstadoCaso | undefined; pagina: number }) {
    const where = {
      agente: 'ASESOR' as const,
      ...(filtro.estado ? { estado: filtro.estado } : {}),
    };
    const [filas, total, activos] = await Promise.all([
      this.bd.successCase.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (filtro.pagina - 1) * LIMITES_CASOS.porPagina,
        take: LIMITES_CASOS.porPagina,
        select: {
          id: true,
          estado: true,
          consulta: true,
          respuesta: true,
          conversationId: true,
          createdAt: true,
          retiradoAt: true,
          creadoPor: { select: { nombre: true } },
          retiradoPor: { select: { nombre: true } },
        },
      }),
      this.bd.successCase.count({ where }),
      this.bd.successCase.count({ where: { agente: 'ASESOR', estado: 'ACTIVO' } }),
    ]);
    return {
      filas: filas.map(({ creadoPor, retiradoPor, ...fila }) => ({
        ...fila,
        creadoPor: creadoPor?.nombre ?? null,
        retiradoPor: retiradoPor?.nombre ?? null,
      })),
      total,
      activos,
      maximoActivos: LIMITES_CASOS.activos,
      porPagina: LIMITES_CASOS.porPagina,
    };
  }

  /**
   * Un borrador desde una conversación: lo que escribió el cliente y lo que respondió el asesor,
   * sin los datos personales que el ocultador reconoce. Los nombres no los reconoce: el admin
   * revisa. Queda en la auditoría como abrir la conversación (docs/03 §22).
   */
  async borrador(conversacionId: string, actor: Actor) {
    const conversacion = await this.bd.conversation.findUnique({
      where: { id: conversacionId },
      select: { id: true, suprimidaAt: true },
    });
    if (!conversacion || conversacion.suprimidaAt) throw noEncontrado(NO_EXISTE_CONVERSACION);
    await this.auditoria.registrarCambio({
      actorId: actor.actorId,
      accion: 'conversacion.consultada',
      entidad: 'Conversation',
      entidadId: conversacionId,
      antes: null,
      despues: null,
      ip: actor.ip,
    });
    const mensajes = await this.bd.message.findMany({
      where: { conversationId: conversacionId, contenido: { not: '' } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 40,
      select: { rol: true, contenido: true },
    });
    const ocultar = await crearOcultador(
      this.bd,
      mensajes.map((m) => m.contenido),
    );
    const de = (rol: 'USUARIO' | 'ASISTENTE', maximo: number) =>
      compacto(
        mensajes
          .filter((m) => m.rol === rol)
          .map((m) => compacto(ocultar(m.contenido)))
          .join('\n'),
      ).slice(0, maximo);
    return {
      conversacionId,
      consulta: de('USUARIO', LIMITES_CASOS.consulta.maximo),
      respuesta: de('ASISTENTE', LIMITES_CASOS.respuesta.maximo),
    };
  }

  /** Crea un caso activo. La ruta exige reautenticación: cambia lo que dice el asesor. */
  async crear(entrada: CasoEntrada, actor: Actor) {
    const consulta = compacto(entrada.consulta);
    const respuesta = compacto(entrada.respuesta);
    await this.revisarTexto(consulta, respuesta);
    if (entrada.conversacionId !== undefined) {
      const origen = await this.bd.conversation.findUnique({
        where: { id: entrada.conversacionId },
        select: { suprimidaAt: true },
      });
      if (!origen || origen.suprimidaAt) throw noEncontrado(NO_EXISTE_CONVERSACION);
    }
    await this.exigirCupo(this.bd);
    // Fuera de la transacción: es una llamada al proveedor (hasta 4 s). La paga el asesor.
    const embedding = await this.ia
      .embeddingDeConsulta(consulta, { agente: 'ASESOR', conversacionId: null })
      .catch(() => null);
    if (!embedding) {
      throw new ErrorNoDisponible(
        'sin_embedding',
        'No se pudo calcular el vector del caso: revise la clave de OpenAI o el tope de gasto.',
      );
    }
    const id = uuid7();
    await this.bd.$transaction(async (tx) => {
      // El mismo candado de las propuestas: una aprobación ve la memoria antes o después.
      await bloquearAgente(tx, 'ASESOR');
      await this.exigirCupo(tx);
      if (entrada.conversacionId !== undefined) {
        // La supresión pudo pasar mientras se calculaba el vector. Compartido: si una supresión
        // la tiene bloqueada, se espera y se vuelve a leer ya suprimida; si llega después,
        // espera a este caso y lo borra.
        const sigue = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "Conversation"
          WHERE id = ${entrada.conversacionId}::uuid AND "suprimidaAt" IS NULL
          FOR SHARE`;
        if (sigue.length === 0) throw noEncontrado(NO_EXISTE_CONVERSACION);
      }
      await insertarCaso(tx, {
        id,
        agente: 'ASESOR',
        conversationId: entrada.conversacionId ?? null,
        consulta,
        respuesta,
        creadoPorId: actor.actorId,
        modelo: embedding.modelo,
        vector: embedding.vector,
      });
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'caso.creado',
          entidad: 'SuccessCase',
          entidadId: id,
          antes: null,
          despues: {
            agente: 'ASESOR',
            estado: 'ACTIVO',
            conversationId: entrada.conversacionId ?? null,
            modelo: embedding.modelo,
          },
        },
        tx,
      );
    });
    return { id };
  }

  /** Lo retira: el asesor deja de verlo en el siguiente turno. No vuelve a activarse. */
  async retirar(id: string, actor: Actor) {
    await this.bd.$transaction(async (tx) => {
      await bloquearAgente(tx, 'ASESOR');
      const caso = await tx.successCase.findUnique({
        where: { id },
        select: { estado: true, agente: true, conversationId: true, modelo: true },
      });
      if (!caso) throw noEncontrado(NO_EXISTE);
      if (caso.estado !== 'ACTIVO') {
        throw new ErrorApi(409, 'ya_retirado', 'El caso ya estaba retirado.');
      }
      await tx.successCase.update({
        where: { id },
        data: { estado: 'RETIRADO', retiradoPorId: actor.actorId, retiradoAt: new Date() },
      });
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'caso.retirado',
          entidad: 'SuccessCase',
          entidadId: id,
          antes: caso,
          despues: { ...caso, estado: 'RETIRADO' },
        },
        tx,
      );
    });
    return { id, estado: 'RETIRADO' as const };
  }

  private async exigirCupo(bd: Pick<ClientePrisma, 'successCase'>): Promise<void> {
    const activos = await bd.successCase.count({ where: { agente: 'ASESOR', estado: 'ACTIVO' } });
    if (activos >= LIMITES_CASOS.activos) {
      throw new ErrorApi(
        409,
        'tope_casos',
        `Ya hay ${LIMITES_CASOS.activos} casos activos. Retire alguno antes de crear otro.`,
      );
    }
  }

  /**
   * Lo que no puede llegar al asesor como ejemplo. Los motivos van por campo, sin el texto: el
   * panel marca dónde está el problema.
   */
  private async revisarTexto(consulta: string, respuesta: string): Promise<void> {
    const detalles: { campo: string; mensaje: string }[] = [];
    const ocultar = await crearOcultador(this.bd, [consulta, respuesta]);
    for (const [campo, texto] of [
      ['consulta', consulta],
      ['respuesta', respuesta],
    ] as const) {
      if (compacto(ocultar(texto)) !== texto) {
        detalles.push({
          campo,
          mensaje: 'Tiene un correo, un teléfono o un documento. Quítelo antes de guardar.',
        });
        continue;
      }
      const hallazgos = revisarSalida(texto, { prompt: '' }).hallazgos;
      if (hallazgos.length > 0) {
        detalles.push({
          campo,
          mensaje:
            'Tiene un precio o una promesa de plazo, descuento, envío o garantía. Los precios ' +
            'salen de la lista del cliente: quítelos.',
        });
        continue;
      }
      if (pareceInyeccion(texto)) {
        detalles.push({ campo, mensaje: 'Parece una instrucción para la IA. Reescríbalo.' });
      }
    }
    if (detalles.length > 0) {
      throw new ErrorApi(422, 'caso_no_valido', 'El caso no se puede guardar así.', detalles);
    }
  }
}
