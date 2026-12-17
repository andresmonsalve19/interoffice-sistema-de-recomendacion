import { AjustesService } from '../ajustes/ajustes.service.js';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { pareceInyeccion, revisarSalida, sinNotaDelGuardian } from '@interoffice/ai';
import { type ClientePrisma, type EstadoCaso, insertarCaso } from '@interoffice/db';
import {
  AVISO_BORRADO_CASOS_DIAS,
  fechaBorradoConversacion,
  limiteBorradoHasta,
  limiteRetencionConversaciones,
  RETENCION_CONVERSACIONES_DIAS,
} from '@interoffice/shared';
import { crearOcultador } from '../asesor/chat/ocultador.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { noEncontrado } from '../comun/bd.js';
import { ErrorApi, ErrorNoDisponible } from '../comun/error-api.js';
import { uuid7 } from '../comun/uuid7.js';
import { PRISMA } from '../configuracion.js';
import { PREFIJO_SESION } from '../evaluacion/evaluacion.service.js';
import { bloquearAgente } from '../ia/candado.js';
import { GatewayIaService } from '../ia/gateway.service.js';
import { MENSAJES_FORMA, problemaDeForma, textoDeCaso } from './texto-caso.js';

/** Valores provisionales (context/12 B72). */
export const LIMITES_CASOS = {
  consulta: { minimo: 10, maximo: 600 },
  respuesta: { minimo: 20, maximo: 1500 },
  /** Casos activos a la vez: cada uno se compara en cada turno. */
  activos: 200,
  porPagina: 25,
  /** Mensajes del final de la conversación que entran al borrador (los demás no se leen). */
  mensajesBorrador: 8,
} as const;

const NO_EXISTE = 'El caso no existe.';
const NO_EXISTE_CONVERSACION = 'La conversación no existe o el cliente pidió suprimir sus datos.';
const CONVERSACION_VENCIDA = `La conversación ya cumplió los ${RETENCION_CONVERSACIONES_DIAS} días y se borra en la próxima vuelta: no sirve como caso.`;

/**
 * Los mensajes más recientes de un rol que caben en `maximo`, en orden. Si el último solo ya no
 * cabe, va cortado. `cortado` dice si quedó algo por fuera.
 */
function delFinal(textos: readonly string[], maximo: number) {
  const elegidos: string[] = [];
  let largo = 0;
  for (let i = textos.length - 1; i >= 0; i--) {
    const texto = textos[i] ?? '';
    const suma = largo + texto.length + (elegidos.length > 0 ? 1 : 0);
    if (suma > maximo) break;
    elegidos.unshift(texto);
    largo = suma;
  }
  if (elegidos.length === 0 && textos.length > 0) {
    return { texto: (textos.at(-1) ?? '').slice(0, maximo).trim(), cortado: true };
  }
  return { texto: elegidos.join('\n'), cortado: elegidos.length < textos.length };
}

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
  private readonly registro = new Logger(CasosService.name);

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(GatewayIaService) private readonly ia: GatewayIaService,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
    @Inject(AjustesService) private readonly ajustes: AjustesService,
  ) {}

  /**
   * Los casos, con la fecha en que se borra cada uno sacado de una conversación (se va con ella a
   * los 90 días, ADR-037) y cuántos activos se borran en los próximos
   * `AVISO_BORRADO_CASOS_DIAS`: el panel avisa para reescribirlos a mano si se quieren conservar.
   * Con `pronto`, solo esos, el que se borra primero arriba.
   */
  async listar(
    filtro: { estado?: EstadoCaso | undefined; pronto?: boolean | undefined; pagina: number },
    ahora = Date.now(),
  ) {
    // Las que el worker habrá borrado de aquí a `AVISO_BORRADO_CASOS_DIAS` días.
    const hasta = ahora + AVISO_BORRADO_CASOS_DIAS * 24 * 60 * 60_000;
    const pronto = {
      agente: 'ASESOR' as const,
      estado: 'ACTIVO' as const,
      conversacion: { createdAt: { lt: limiteBorradoHasta(hasta) } },
    };
    const where = filtro.pronto
      ? pronto
      : { agente: 'ASESOR' as const, ...(filtro.estado ? { estado: filtro.estado } : {}) };
    const [filas, total, activos, porBorrarse, primero] = await Promise.all([
      this.bd.successCase.findMany({
        where,
        orderBy: filtro.pronto
          ? [{ conversacion: { createdAt: 'asc' as const } }, { id: 'asc' as const }]
          : [{ createdAt: 'desc' as const }, { id: 'desc' as const }],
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
          conversacion: { select: { createdAt: true } },
        },
      }),
      this.bd.successCase.count({ where }),
      this.bd.successCase.count({ where: { agente: 'ASESOR', estado: 'ACTIVO' } }),
      this.bd.successCase.count({ where: pronto }),
      this.bd.conversation.findFirst({
        where: { casos: { some: { agente: 'ASESOR', estado: 'ACTIVO' } } },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      }),
    ]);
    return {
      filas: filas.map(({ creadoPor, retiradoPor, conversacion, ...fila }) => {
        const borraEl = conversacion
          ? fechaBorradoConversacion(conversacion.createdAt, ahora)
          : null;
        return {
          ...fila,
          creadoPor: creadoPor?.nombre ?? null,
          retiradoPor: retiradoPor?.nombre ?? null,
          borraEl,
          // Los mismos que cuenta `porBorrarse`: el panel los marca con texto.
          seBorraPronto: fila.estado === 'ACTIVO' && borraEl !== null && borraEl.getTime() <= hasta,
        };
      }),
      total,
      activos,
      porBorrarse,
      proximoBorrado:
        porBorrarse > 0 && primero ? fechaBorradoConversacion(primero.createdAt, ahora) : null,
      diasAviso: AVISO_BORRADO_CASOS_DIAS,
      diasRetencion: RETENCION_CONVERSACIONES_DIAS,
      maximoActivos: LIMITES_CASOS.activos,
      porPagina: LIMITES_CASOS.porPagina,
    };
  }

  /**
   * Un borrador desde una conversación: lo último que escribió el cliente y lo último que
   * respondió el asesor, sin los datos personales que el ocultador reconoce. Los nombres y las
   * direcciones no los reconoce: el admin reescribe y revisa. Queda en la auditoría como abrir la
   * conversación (docs/03 §22).
   */
  async borrador(conversacionId: string, actor: Actor) {
    await this.exigirDesdeConversacion();
    const creada = await this.exigirConversacion(this.bd, conversacionId);
    await this.auditoria.registrarCambio({
      actorId: actor.actorId,
      accion: 'conversacion.consultada',
      entidad: 'Conversation',
      entidadId: conversacionId,
      antes: null,
      despues: null,
      ip: actor.ip,
    });
    return {
      conversacionId,
      // El caso se borra con su conversación (ADR-037): el panel lo dice antes de guardarlo.
      borraEl: fechaBorradoConversacion(creada, Date.now()),
      diasRetencion: RETENCION_CONVERSACIONES_DIAS,
      ...(await this.textosDeBorrador(conversacionId)),
    };
  }

  /** Crea un caso activo. La ruta exige reautenticación: cambia lo que dice el asesor. */
  async crear(entrada: CasoEntrada, actor: Actor) {
    const consulta = textoDeCaso(entrada.consulta);
    const respuesta = textoDeCaso(entrada.respuesta);
    if (entrada.conversacionId !== undefined) {
      await this.exigirDesdeConversacion();
      await this.exigirConversacion(this.bd, entrada.conversacionId);
    }
    await this.revisarTexto(consulta, respuesta, entrada.conversacionId);
    await this.exigirCupo(this.bd);
    // Fuera de la transacción: es una llamada al proveedor (hasta 4 s). La paga el asesor.
    const embedding = await this.ia
      .embeddingDeConsulta(consulta, { agente: 'ASESOR', conversacionId: null })
      .catch((error: unknown) => {
        // Solo la clase: el error del proveedor puede traer el texto.
        this.registro.warn({
          evento: 'memoria.caso_sin_embedding',
          error: error instanceof Error ? error.name : 'desconocido',
        });
        return null;
      });
    if (!embedding) {
      throw new ErrorNoDisponible(
        'sin_embedding',
        'No se pudo preparar el caso para el asesor. Revise la clave de OpenAI o el tope de ' +
          'gasto en Inteligencia artificial.',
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

  /** Guardar un caso desde una conversación es otra finalidad: apagado salvo que se encienda. */
  private async exigirDesdeConversacion(): Promise<void> {
    if (!(await this.ajustes.encendida('memoriaDesdeConversacion'))) {
      throw new ErrorApi(
        403,
        'desde_conversacion_apagado',
        'Guardar un caso a partir de una conversación está apagado hasta que el aviso de ' +
          'privacidad lo cubra. Puede escribir el caso a mano.',
      );
    }
  }

  /**
   * La conversación existe, no está suprimida, no cumplió los 90 días (el cliente ya no la ve, como
   * en HistorialService, y el worker la borra en la próxima vuelta) y no es de una evaluación del
   * set dorado. Devuelve cuándo se creó: de ahí sale cuándo se borra.
   */
  private async exigirConversacion(
    bd: Pick<ClientePrisma, 'conversation'>,
    conversacionId: string,
  ): Promise<Date> {
    const conversacion = await bd.conversation.findUnique({
      where: { id: conversacionId },
      select: { createdAt: true, suprimidaAt: true, sesion: { select: { tokenHash: true } } },
    });
    if (!conversacion || conversacion.suprimidaAt) throw noEncontrado(NO_EXISTE_CONVERSACION);
    if (conversacion.createdAt < limiteRetencionConversaciones(Date.now())) {
      throw noEncontrado(CONVERSACION_VENCIDA);
    }
    if (conversacion.sesion?.tokenHash.startsWith(PREFIJO_SESION)) {
      throw new ErrorApi(
        409,
        'conversacion_de_evaluacion',
        'La conversación es de una evaluación del set dorado: no sirve como caso.',
      );
    }
    return conversacion.createdAt;
  }

  /** Lo que propone el borrador; también sirve para saber si el admin lo reescribió. */
  private async textosDeBorrador(conversacionId: string) {
    const recientes = await this.bd.message.findMany({
      where: { conversationId: conversacionId, contenido: { not: '' } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: LIMITES_CASOS.mensajesBorrador,
      select: { rol: true, contenido: true },
    });
    const mensajes = recientes.reverse();
    const ocultar = await crearOcultador(
      this.bd,
      mensajes.map((m) => m.contenido),
    );
    // La nota del guardián es para el cliente; no es parte de cómo se resolvió.
    const de = (rol: 'USUARIO' | 'ASISTENTE') =>
      mensajes
        .filter((m) => m.rol === rol)
        .map((m) =>
          textoDeCaso(ocultar(rol === 'ASISTENTE' ? sinNotaDelGuardian(m.contenido) : m.contenido)),
        )
        .filter(Boolean);
    const consulta = delFinal(de('USUARIO'), LIMITES_CASOS.consulta.maximo);
    const respuesta = delFinal(de('ASISTENTE'), LIMITES_CASOS.respuesta.maximo);
    return {
      consulta: consulta.texto,
      respuesta: respuesta.texto,
      cortado: consulta.cortado || respuesta.cortado,
    };
  }

  /**
   * Lo que no puede llegar al asesor como ejemplo. Los motivos van por campo, sin el texto: el
   * panel marca dónde está el problema. El texto ya va normalizado ({@link textoDeCaso}): los
   * largos se miden otra vez, porque «…» crece al normalizarse.
   */
  private async revisarTexto(
    consulta: string,
    respuesta: string,
    conversacionId: string | undefined,
  ): Promise<void> {
    const detalles: { campo: string; mensaje: string }[] = [];
    const ocultar = await crearOcultador(this.bd, [consulta, respuesta]);
    for (const [campo, texto] of [
      ['consulta', consulta],
      ['respuesta', respuesta],
    ] as const) {
      const { minimo, maximo } = LIMITES_CASOS[campo];
      if (texto.length < minimo || texto.length > maximo) {
        detalles.push({
          campo,
          mensaje: `Debe tener entre ${minimo} y ${maximo} caracteres (sin espacios repetidos).`,
        });
        continue;
      }
      if (textoDeCaso(ocultar(texto)) !== texto) {
        detalles.push({
          campo,
          mensaje: 'Tiene un correo, un teléfono o un documento. Quítelo antes de guardar.',
        });
        continue;
      }
      const forma = problemaDeForma(texto);
      if (forma) {
        detalles.push({ campo, mensaje: MENSAJES_FORMA[forma] });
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
    // Lo que escribió el cliente no se guarda tal cual: el admin cuenta la necesidad con sus
    // palabras, sin nombres ni datos que el ocultador no reconoce.
    if (conversacionId !== undefined && !detalles.some((d) => d.campo === 'consulta')) {
      const borrador = await this.textosDeBorrador(conversacionId);
      if (borrador.consulta !== '' && borrador.consulta === consulta) {
        detalles.push({
          campo: 'consulta',
          mensaje:
            'Es igual a lo que escribió el cliente. Cuente la necesidad con sus palabras, sin ' +
            'copiar su texto.',
        });
      }
    }
    if (detalles.length > 0) {
      throw new ErrorApi(422, 'caso_no_valido', 'El caso no se puede guardar así.', detalles);
    }
  }
}
