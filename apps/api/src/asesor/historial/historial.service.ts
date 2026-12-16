import { Inject, Injectable } from '@nestjs/common';
import { sinNotaDelGuardian } from '@interoffice/ai';
import {
  idsParaTarjetas,
  limiteRetencionConversaciones,
  type LlamadaVista,
} from '@interoffice/shared';
import type { ClientePrisma } from '@interoffice/db';
import { ErrorApi } from '../../comun/error-api.js';
import { PRISMA, RELOJ, type Reloj } from '../../configuracion.js';
import type { SesionValidada } from '../../sesion-cliente/sesion-cliente.service.js';
import { ChatService, IP_EVALUACION, LIMITES_CHAT } from '../chat/chat.service.js';

/**
 * Cuántas conversaciones ve el cliente en «Conversaciones» (las más recientes; context/12 B91,
 * docs/03 §43). Además, solo las de los últimos `RETENCION_CONVERSACIONES_DIAS`: el worker borra
 * las más viejas cada noche y, mientras tanto, aquí ya no se ven ni se abren.
 */
export const MAX_CONVERSACIONES_CLIENTE = 30;
/** Largo del título de cada conversación: el inicio del primer mensaje del cliente. */
export const LARGO_TITULO = 80;

export interface ResumenConversacion {
  id: string;
  titulo: string;
  /** El último mensaje, en ISO 8601. */
  ultimoMensaje: string;
  preguntas: number;
}

export type MensajeHistorial =
  | { id: string; rol: 'cliente'; texto: string }
  | {
      id: string;
      rol: 'asesor';
      texto: string;
      /** La nota del guardián (ADR-019), aparte, como la vio el cliente. */
      nota: string | null;
      /** La respuesta se cortó (el cliente la detuvo, se acabó el tiempo o falló la IA). */
      interrumpida: boolean;
      /** Los productos de sus tarjetas: el precio lo pone la web con la lista de la sesión. */
      ids: string[];
      voto: 'UP' | 'DOWN' | null;
    };

export interface ConversacionAbierta {
  id: string;
  mensajes: MensajeHistorial[];
  /** Llegó al tope de mensajes: se puede leer, pero no seguir. */
  llena: boolean;
}

type Objeto = Record<string, unknown>;
const esObjeto = (valor: unknown): valor is Objeto => typeof valor === 'object' && valor !== null;

/**
 * Los productos que el asesor mostró en una respuesta guardada, con la misma regla que la web
 * usa en vivo (`idsParaTarjetas`): los ids de `precio_para_cliente` o, si no lo llamó, lo que
 * trajeron sus búsquedas y el texto nombra. Lo guardado se lee con cuidado: cualquier forma rara
 * no aporta ids.
 */
export function idsDeRespuesta(toolCalls: unknown, texto: string): string[] {
  if (!esObjeto(toolCalls) || !Array.isArray(toolCalls['mensajes'])) return [];
  const partes = toolCalls['mensajes'].flatMap((m: unknown) =>
    esObjeto(m) && Array.isArray(m['content']) ? (m['content'] as unknown[]) : [],
  );
  const resultados = new Map<string, { salida: unknown; fallida: boolean }>();
  for (const parte of partes) {
    if (!esObjeto(parte) || parte['type'] !== 'tool-result') continue;
    if (typeof parte['toolCallId'] !== 'string') continue;
    const salida = parte['output'];
    const tipo = esObjeto(salida) ? salida['type'] : null;
    resultados.set(parte['toolCallId'], {
      salida: esObjeto(salida) && tipo === 'json' ? salida['value'] : undefined,
      fallida: typeof tipo === 'string' && tipo.startsWith('error'),
    });
  }
  const llamadas: LlamadaVista[] = [];
  for (const parte of partes) {
    if (!esObjeto(parte) || parte['type'] !== 'tool-call') continue;
    if (typeof parte['toolName'] !== 'string') continue;
    const id = parte['toolCallId'];
    const resultado = typeof id === 'string' ? resultados.get(id) : undefined;
    llamadas.push({
      herramienta: parte['toolName'],
      entrada: parte['input'],
      salida: resultado?.salida,
      fallida: resultado?.fallida ?? false,
    });
  }
  return idsParaTarjetas(llamadas, texto);
}

/** El título de la lista: el primer mensaje del cliente, en una línea y recortado. */
export function tituloDe(primerMensaje: string | null): string {
  const linea = (primerMensaje ?? '').replace(/\s+/g, ' ').trim();
  if (linea === '') return 'Conversación';
  return linea.length > LARGO_TITULO ? `${linea.slice(0, LARGO_TITULO - 1).trimEnd()}…` : linea;
}

/**
 * Las conversaciones guardadas del cliente (ADR-037): las lista y abre una para leerla o
 * seguirla desde la sesión de ahora. Solo las de su propio cliente verificado, de cualquiera de
 * sus sesiones, sin las suprimidas ni las del set dorado. Nunca devuelve precios: las tarjetas
 * se piden aparte con la lista de la sesión (`POST /api/cliente/tarjetas`).
 */
@Injectable()
export class HistorialService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(ChatService) private readonly chat: ChatService,
    @Inject(RELOJ) private readonly reloj: Reloj,
  ) {}

  async listar(sesion: SesionValidada): Promise<ResumenConversacion[]> {
    const filas = await this.bd.$queryRaw<
      { id: string; ultimo: Date; preguntas: bigint; primero: string | null }[]
    >`
      SELECT c.id, u.ultimo, u.preguntas,
             (SELECT m.contenido FROM "Message" m
              WHERE m."conversationId" = c.id AND m.rol = 'USUARIO'
              ORDER BY m."createdAt" ASC LIMIT 1) AS primero
      FROM "Conversation" c
      JOIN "ClientSession" s ON s.id = c."clientSessionId"
      JOIN "Client" cl ON cl.id = s."clientId"
      JOIN LATERAL (
        SELECT max(m."createdAt") AS ultimo,
               count(*) FILTER (WHERE m.rol = 'USUARIO') AS preguntas
        FROM "Message" m
        WHERE m."conversationId" = c.id AND m.rol IN ('USUARIO', 'ASISTENTE')
      ) u ON true
      WHERE s."clientId" = ${sesion.clienteVerificadoId}::uuid
        AND s."ipHash" <> ${IP_EVALUACION}
        AND s."otpVerificadoAt" >= cl."contrasenaAt"
        AND c."suprimidaAt" IS NULL AND c.estado = 'ACTIVA'
        AND c."createdAt" >= ${limiteRetencionConversaciones(this.reloj())}
        AND u.preguntas > 0
      ORDER BY u.ultimo DESC, c.id DESC
      LIMIT ${MAX_CONVERSACIONES_CLIENTE}
    `;
    return filas.map((f) => ({
      id: f.id,
      titulo: tituloDe(f.primero),
      ultimoMensaje: f.ultimo.toISOString(),
      preguntas: Number(f.preguntas),
    }));
  }

  /**
   * Abre una conversación del cliente y la pasa a la sesión de ahora: así el chat, las
   * calificaciones y la cotización siguen con las mismas reglas de siempre (la conversación es de
   * la sesión que la usa). Si otra sesión del mismo cliente la tenía, esa ya no puede seguirla.
   * Una ajena, suprimida o inexistente responde igual: 404.
   */
  async abrir(sesion: SesionValidada, id: string): Promise<ConversacionAbierta> {
    if (this.chat.conversacionEnCurso(id)) {
      throw new ErrorApi(
        409,
        'turno_en_curso',
        'Offi todavía está respondiendo en esa conversación. Intente de nuevo en unos segundos.',
      );
    }
    // Una sola sentencia revisa que sea suya y la pasa: no hay hueco entre leer y escribir. La
    // lista de la conversación pasa a ser la de la sesión, como al crearla (chat.service).
    const movidas = await this.bd.$executeRaw`
      UPDATE "Conversation" c
      SET "clientSessionId" = ${sesion.id}::uuid,
          "priceListNumero" = (SELECT l.numero FROM "PriceList" l WHERE l.id = ${sesion.priceListId}::uuid),
          "updatedAt" = now()
      FROM "ClientSession" s
      JOIN "Client" cl ON cl.id = s."clientId"
      WHERE c.id = ${id}::uuid
        AND s.id = c."clientSessionId"
        AND s."clientId" = ${sesion.clienteVerificadoId}::uuid
        AND s."ipHash" <> ${IP_EVALUACION}
        AND s."otpVerificadoAt" >= cl."contrasenaAt"
        AND c."suprimidaAt" IS NULL
        AND c.estado = 'ACTIVA'
        AND c."createdAt" >= ${limiteRetencionConversaciones(this.reloj())}
    `;
    if (movidas === 0) {
      throw new ErrorApi(
        404,
        'no_encontrado',
        'La conversación no existe o ya no está disponible.',
      );
    }

    const guardados = await this.bd.message.findMany({
      where: { conversationId: id, rol: { in: ['USUARIO', 'ASISTENTE'] } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      // Con el tope de la conversación caben todas: cada pregunta, con su respuesta.
      take: LIMITES_CHAT.mensajesPorConversacion * 2 + 2,
      select: {
        id: true,
        rol: true,
        contenido: true,
        toolCalls: true,
        feedback: { select: { valor: true } },
      },
    });
    const mensajes = guardados.map((m): MensajeHistorial => {
      if (m.rol === 'USUARIO') return { id: m.id, rol: 'cliente', texto: m.contenido };
      const texto = sinNotaDelGuardian(m.contenido);
      const nota = m.contenido.slice(texto.length).trim();
      const interrumpida =
        esObjeto(m.toolCalls) && m.toolCalls['interrumpido'] === true && texto.trim() === '';
      return {
        id: m.id,
        rol: 'asesor',
        texto,
        nota: nota === '' ? null : nota,
        interrumpida,
        ids: idsDeRespuesta(m.toolCalls, texto),
        voto: m.feedback?.valor ?? null,
      };
    });
    const preguntas = mensajes.filter((m) => m.rol === 'cliente').length;
    return { id, mensajes, llena: preguntas >= LIMITES_CHAT.mensajesPorConversacion };
  }
}
