import { AjustesService } from '../ajustes/ajustes.service.js';
import { createHash } from 'node:crypto';
import {
  Inject,
  Injectable,
  type BeforeApplicationShutdown,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import {
  type CalificacionEvaluador,
  type ProveedorIA,
  CRITERIOS_EVALUADOR,
  ErrorDeIA,
  fallasDe,
  leerCalificacion,
  type MensajeParaEvaluar,
  puntajeGlobal,
  registroDeRespuesta,
  type RegistroDeRespuesta,
  transcripcionParaEvaluar,
} from '@interoffice/ai';
import { type ClientePrisma, Prisma } from '@interoffice/db';
import { crearOcultador } from '../asesor/chat/ocultador.js';
import { uuid7 } from '../comun/uuid7.js';
import { ENTORNO, PRISMA } from '../configuracion.js';
import type { Entorno } from '../entorno.js';
import { periodos } from '../gasto/periodos.js';
import { GatewayIaService } from '../ia/gateway.service.js';

/**
 * Tiempos y topes del evaluador (tarea 7.1, ADR-025). Provisionales (context/12 B67): se
 * ajustan con el uso real.
 */
export interface OpcionesEvaluador {
  /** Una conversación sin mensajes en este tiempo se da por terminada. */
  inactividadMs: number;
  /** Solo se califican las conversaciones con actividad en esta ventana. */
  ventanaMs: number;
  /** Conversaciones que toma cada pasada. */
  lote: number;
  /** Calificaciones a la vez dentro de una pasada. */
  concurrencia: number;
  /** Intentos fallidos seguidos antes de dejarla (hasta que llegue otro mensaje). */
  intentosMaximos: number;
  /** Espera antes de reintentar una calificación fallida. */
  esperaReintentoMs: number;
  /** Una toma sin terminar en este tiempo se puede retomar (la API se cayó a mitad). */
  plazoTomaMs: number;
  /** Cada cuánto corre la pasada automática (con `EVALUADOR_ACTIVO=si`). */
  intervaloMs: number;
  /** Tiempo máximo de cada llamada al modelo, con reintentos y respaldo. */
  tiempoPorConversacionMs: number;
  /**
   * Deja de calificar cuando lo gastado en el mes pasa esta parte del tope (0,8 = el 80 %): lo
   * que queda es para el chat. Sin tope en el panel no aplica.
   */
  fraccionMaximaDelTope: number;
  /** Llamadas del evaluador al día (de Colombia), como máximo. */
  llamadasPorDia: number;
}

export const OPCIONES_EVALUADOR = Symbol('OPCIONES_EVALUADOR');

const MINUTO = 60_000;

export const OPCIONES_EVALUADOR_DEFECTO: OpcionesEvaluador = {
  inactividadMs: 30 * MINUTO,
  ventanaMs: 7 * 24 * 60 * MINUTO,
  lote: 10,
  concurrencia: 2,
  intentosMaximos: 3,
  esperaReintentoMs: 60 * MINUTO,
  plazoTomaMs: 15 * MINUTO,
  intervaloMs: 5 * MINUTO,
  tiempoPorConversacionMs: 90_000,
  fraccionMaximaDelTope: 0.8,
  llamadasPorDia: 300,
};

/** Espera al apagar a las calificaciones en curso antes de cortarlas. */
const ESPERA_APAGADO_MS = 5_000;

/**
 * Errores que no son culpa de la conversación: se suelta sin contar un intento y el resto del
 * lote también se suelta (con el tope, sin clave o sin configuración, las demás fallarían igual).
 */
const CORTAN_LA_PASADA = new Set([
  'PRESUPUESTO',
  'SIN_CONFIGURACION',
  'SIN_PROMPT',
  'SIN_CLAVE',
  'CANCELADA',
]);

/** Lo que pasó con cada conversación de una pasada. */
export type ResultadoCalificacion =
  | 'CALIFICADA'
  | 'FALLIDA'
  /** Cambió mientras se calificaba (otro mensaje o la supresión): se descarta. */
  | 'CAMBIO'
  /** El tope de gasto, la configuración o el apagado: se suelta para otra pasada. */
  | 'SOLTADA';

export interface ResultadoPasada {
  /**
   * Por qué no se calificó nada, si no se pudo empezar. `CUPO`: el gasto del mes pasó la parte
   * del tope que le toca al evaluador, o se acabaron sus llamadas del día.
   */
  omitida: 'EN_CURSO' | 'DETENIDA' | 'CUPO' | 'SIN_CONFIGURACION' | null;
  conversaciones: { conversacionId: string; resultado: ResultadoCalificacion }[];
}

/** Las señales de docs/04 §6 que se guardan con la calificación. */
export interface SenalesConversacion {
  votosPositivos: number;
  votosNegativos: number;
  cotizacion: boolean;
  turnosCliente: number;
  /** Turnos del cliente hasta la primera tarjeta con precio; `null` si no hubo. */
  turnosHastaRecomendar: number | null;
  /** Respuestas del asesor que dicen «no encontré» (o «no encontramos»…). */
  noEncontre: number;
  interrumpidas: number;
  /** Cuántas veces corrigió el guardián cada cosa. */
  guardian: Record<string, number>;
  preguntasRepetidas: boolean;
  abandono: boolean;
  /** Los criterios en falla (de 2 o menos): las «fallas etiquetadas» para el optimizador. */
  fallas: string[];
}

interface MensajeLeido {
  id: string;
  rol: 'USUARIO' | 'ASISTENTE';
  contenido: string;
  toolCalls: unknown;
  createdAt: Date;
}

interface Toma {
  evaluacionId: string;
  conversacionId: string;
  tomadaAt: Date;
  /** El último mensaje al tomarla (y, ya leída, el último leído): ata los intentos fallidos. */
  ultimo: Date;
}

/** «No encontré» o «no encontramos» del asesor (no «no encontraba» ni «no encontró»). */
const NO_ENCONTRE = /\bno\s+(?:lo\s+|la\s+|los\s+|las\s+)?encontr(?:é|e|amos)(?!\p{L})/iu;

/** Resumen de lo leído: si cambia antes de guardar, la calificación ya no vale. */
function huellaDe(mensajes: readonly { id: string; contenido: string }[]): string {
  const hash = createHash('sha256');
  for (const m of mensajes) hash.update(m.id).update('\0').update(m.contenido).update('\0');
  return hash.digest('hex');
}

/** Las señales que se miden en código, sin el modelo. */
export function senalesDe(
  mensajes: readonly { rol: 'USUARIO' | 'ASISTENTE'; contenido: string }[],
  registros: ReadonlyMap<number, RegistroDeRespuesta>,
  votos: readonly { valor: 'UP' | 'DOWN' }[],
  cotizacion: boolean,
): Omit<SenalesConversacion, 'preguntasRepetidas' | 'abandono' | 'fallas'> {
  let turnosCliente = 0;
  let turnosHastaRecomendar: number | null = null;
  let noEncontre = 0;
  let interrumpidas = 0;
  const guardian: Record<string, number> = {};
  mensajes.forEach((m, i) => {
    if (m.rol === 'USUARIO') {
      turnosCliente++;
      return;
    }
    const r = registros.get(i);
    if (NO_ENCONTRE.test(m.contenido)) noEncontre++;
    if (r?.interrumpido) interrumpidas++;
    for (const h of r?.guardian ?? []) guardian[h] = (guardian[h] ?? 0) + 1;
    if (turnosHastaRecomendar === null && r?.herramientas.includes('precio_para_cliente')) {
      turnosHastaRecomendar = turnosCliente;
    }
  });
  return {
    votosPositivos: votos.filter((v) => v.valor === 'UP').length,
    votosNegativos: votos.filter((v) => v.valor === 'DOWN').length,
    cotizacion,
    turnosCliente,
    turnosHastaRecomendar,
    noEncontre,
    interrumpidas,
    guardian,
  };
}

/**
 * El evaluador asíncrono (tarea 7.1, ADR-025, docs/04 §6). Toma las conversaciones terminadas
 * (sin mensajes en `inactividadMs`) que no tienen calificación o que siguieron después de la
 * última, las califica con el agente EVALUADOR del gateway (su modelo, su prompt activo y el
 * tope de gasto) y guarda la rúbrica en `ConversationEval` y el puntaje y el resumen en la
 * conversación. Encendido en Configuración (y sin `EVALUADOR_ACTIVO=no`), corre solo cada `intervaloMs`; las pruebas llaman
 * `pasada()`. Varias instancias no se pisan: cada conversación se toma en la BD antes de leerla.
 */
@Injectable()
export class EvaluadorService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly registro = new Logger(EvaluadorService.name);
  private reloj: NodeJS.Timeout | undefined;
  private enCurso: Promise<ResultadoPasada> | undefined;
  private readonly apagado = new AbortController();
  private avisoSinConfiguracion = false;

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(ENTORNO) private readonly entorno: Entorno,
    @Inject(OPCIONES_EVALUADOR) private readonly opciones: OpcionesEvaluador,
    @Inject(GatewayIaService) private readonly ia: GatewayIaService,
    @Inject(AjustesService) private readonly ajustes: Pick<AjustesService, 'encendida'>,
  ) {}

  onApplicationBootstrap(): void {
    // `no` en el `.env` es el freno: ni se programa. Si no, cada vuelta mira el interruptor de
    // Configuración (ADR-042), que se enciende y apaga sin reiniciar.
    if (this.entorno.EVALUADOR_ACTIVO === 'no') return;
    this.reloj = setInterval(() => void this.vueltaProgramada(), this.opciones.intervaloMs);
    this.reloj.unref();
    this.registro.log({ evento: 'evaluador.activo', cadaMs: this.opciones.intervaloMs });
  }

  /** Antes de cerrar la BD (que se cierra en `onApplicationShutdown`): así alcanza a soltar. */
  async beforeApplicationShutdown(): Promise<void> {
    clearInterval(this.reloj);
    const enCurso = this.enCurso;
    if (!enCurso) return;
    let reloj: NodeJS.Timeout | undefined;
    const espera = new Promise<void>((listo) => {
      reloj = setTimeout(listo, ESPERA_APAGADO_MS);
    });
    await Promise.race([enCurso.then(() => undefined), espera]);
    // Lo que no alcanzó se corta y se suelta (sin contar un intento).
    this.apagado.abort();
    await enCurso.catch(() => undefined);
    clearTimeout(reloj);
  }

  private async vueltaProgramada(): Promise<void> {
    try {
      if (!(await this.ajustes.encendida('evaluador'))) return;
    } catch {
      return;
    }
    await this.pasadaSinErrores();
  }

  private async pasadaSinErrores(): Promise<void> {
    try {
      await this.pasada();
    } catch (error) {
      // Sin el mensaje: podría traer datos de la conexión.
      this.registro.error({
        evento: 'evaluador.pasada_fallo',
        error: error instanceof Error ? error.name : 'desconocido',
      });
    }
  }

  /** Una pasada: toma un lote de conversaciones terminadas y las califica. */
  pasada(): Promise<ResultadoPasada> {
    if (this.enCurso) return Promise.resolve({ omitida: 'EN_CURSO', conversaciones: [] });
    const enCurso = this.correrPasada().finally(() => {
      this.enCurso = undefined;
    });
    this.enCurso = enCurso;
    return enCurso;
  }

  private async correrPasada(): Promise<ResultadoPasada> {
    if (await this.ia.detenida()) return { omitida: 'DETENIDA', conversaciones: [] };
    const disponibles = await this.llamadasDisponibles();
    if (disponibles <= 0) return { omitida: 'CUPO', conversaciones: [] };
    const config = await this.ia.configuracion('EVALUADOR');
    if (!config?.prompt) {
      if (!this.avisoSinConfiguracion) {
        this.registro.warn({ evento: 'evaluador.sin_configuracion' });
        this.avisoSinConfiguracion = true;
      }
      return { omitida: 'SIN_CONFIGURACION', conversaciones: [] };
    }
    this.avisoSinConfiguracion = false;

    const tomas = await this.tomar(Math.min(this.opciones.lote, disponibles));
    const conversaciones: ResultadoPasada['conversaciones'] = [];
    let siguiente = 0;
    let cortada = false;
    const trabajar = async () => {
      while (siguiente < tomas.length) {
        const toma = tomas[siguiente++]!;
        try {
          const [resultado, cortar] = cortada
            ? [await this.soltar(toma, 'PASADA_CORTADA', false), false]
            : await this.calificarSinErrores(toma);
          if (cortar) cortada = true;
          conversaciones.push({ conversacionId: toma.conversacionId, resultado });
        } catch (error) {
          // No se pudo ni soltar (la BD): queda EN_CURSO y otra pasada la retoma tras el plazo.
          // Las demás tomas siguen.
          this.registro.error({
            evento: 'evaluador.soltar_fallo',
            conversacion: toma.conversacionId,
            error: error instanceof Error ? error.name : 'desconocido',
          });
          conversaciones.push({ conversacionId: toma.conversacionId, resultado: 'SOLTADA' });
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(this.opciones.concurrencia, tomas.length) }, trabajar),
    );
    if (conversaciones.length > 0) {
      const cuenta = (r: ResultadoCalificacion) =>
        conversaciones.filter((c) => c.resultado === r).length;
      this.registro.log({
        evento: 'evaluador.pasada',
        calificadas: cuenta('CALIFICADA'),
        fallidas: cuenta('FALLIDA'),
        cambiadas: cuenta('CAMBIO'),
        soltadas: cuenta('SOLTADA'),
      });
    }
    return { omitida: null, conversaciones };
  }

  /**
   * Cuántas llamadas puede hacer el evaluador ahora: 0 si el gasto del mes pasó su parte del
   * tope o si ya hizo las del día. El chat conserva el resto del presupuesto.
   */
  private async llamadasDisponibles(): Promise<number> {
    const fraccion = await this.ia.fraccionDelTope();
    if (fraccion !== null && fraccion >= this.opciones.fraccionMaximaDelTope) {
      this.registro.warn({ evento: 'evaluador.cupo', causa: 'TOPE' });
      return 0;
    }
    const p = periodos(new Date());
    const hechas = await this.bd.usageEvent.count({
      where: { agente: 'EVALUADOR', createdAt: { gte: p.inicioHoy, lt: p.finHoy } },
    });
    const disponibles = this.opciones.llamadasPorDia - hechas;
    if (disponibles <= 0) this.registro.warn({ evento: 'evaluador.cupo', causa: 'DIA' });
    return disponibles;
  }

  /**
   * Toma en una sola sentencia las conversaciones que tocan: terminadas, dentro de la ventana,
   * con al menos un mensaje del cliente y una respuesta, sin suprimir, y sin calificación
   * vigente. Una fallida se retoma cuando llega su `proximoIntentoAt` o un mensaje nuevo.
   *
   * Otra pasada (u otra instancia) que llegue a la vez no toma las mismas: la fila se toma solo
   * si sigue como se leyó (mismo `updatedAt`), así que tampoco se retoma una que otra pasada
   * acabó de calificar. El costo: un agregado por conversación de la ventana en cada pasada,
   * con el índice de `Message (conversationId, createdAt)` (anotado en docs/03 §33).
   */
  private async tomar(lote: number): Promise<Toma[]> {
    const o = this.opciones;
    const ahora = new Date();
    const corte = new Date(ahora.getTime() - o.inactividadMs);
    const ventana = new Date(ahora.getTime() - o.ventanaMs);
    const plazo = new Date(ahora.getTime() - o.plazoTomaMs);
    const ids = Array.from({ length: lote }, () => uuid7());
    const filas = await this.bd.$queryRaw<{ id: string; conversationId: string; ultimo: Date }[]>`
      WITH candidatas AS (
        SELECT c.id, u.ultimo, e."updatedAt" AS visto,
               row_number() OVER (ORDER BY u.ultimo, c.id) AS orden
        FROM "Conversation" c
        JOIN LATERAL (
          SELECT max(m."createdAt") AS ultimo,
                 count(*) FILTER (WHERE m.rol = 'USUARIO') AS cliente,
                 count(*) FILTER (WHERE m.rol = 'ASISTENTE') AS asesor
          FROM "Message" m
          WHERE m."conversationId" = c.id AND m.rol IN ('USUARIO', 'ASISTENTE')
        ) u ON true
        LEFT JOIN "ConversationEval" e ON e."conversationId" = c.id
        WHERE c."updatedAt" >= ${ventana} AND c."suprimidaAt" IS NULL
          AND u.ultimo >= ${ventana} AND u.ultimo < ${corte}
          AND u.cliente > 0 AND u.asesor > 0
          AND (
            e.id IS NULL
            OR (e.estado = 'CALIFICADA' AND e."hastaMensajeAt" < u.ultimo)
            OR (e.estado = 'FALLIDA' AND (
                  e."proximoIntentoAt" <= ${ahora} OR e."hastaMensajeAt" < u.ultimo))
            OR (e.estado = 'EN_CURSO' AND e."tomadaAt" < ${plazo})
          )
        ORDER BY u.ultimo, c.id
        LIMIT ${lote}
      ),
      -- Antes de escribir, la conversación en KEY SHARE y sin esperar: la que tenga en fila una
      -- supresión o un guardado se salta. Así la llave foránea del INSERT no espera a la
      -- supresión mientras esta espera una evaluación ya tomada aquí (bloqueo mutuo).
      libres AS (
        SELECT c.id FROM "Conversation" c
        WHERE c.id IN (SELECT id FROM candidatas)
        ORDER BY c.id
        FOR KEY SHARE SKIP LOCKED
      ),
      nuevos AS (
        SELECT id, orden FROM unnest(${ids}::uuid[]) WITH ORDINALITY AS t(id, orden)
      ),
      tomadas AS (
        INSERT INTO "ConversationEval" (id, "conversationId", estado, "tomadaAt", "updatedAt")
        SELECT nuevos.id, candidatas.id, 'EN_CURSO', ${ahora}, coalesce(candidatas.visto, ${ahora})
        FROM candidatas JOIN nuevos USING (orden) JOIN libres ON libres.id = candidatas.id
        ON CONFLICT ("conversationId") DO UPDATE
          SET estado = 'EN_CURSO', "tomadaAt" = EXCLUDED."tomadaAt", "updatedAt" = ${ahora}
          WHERE "ConversationEval"."updatedAt" IS NOT DISTINCT FROM EXCLUDED."updatedAt"
            AND ("ConversationEval".estado <> 'EN_CURSO' OR "ConversationEval"."tomadaAt" < ${plazo})
        RETURNING id, "conversationId"
      )
      SELECT t.id, t."conversationId", candidatas.ultimo
      FROM tomadas t JOIN candidatas ON candidatas.id = t."conversationId"`;
    return filas.map((f) => ({
      evaluacionId: f.id,
      conversacionId: f.conversationId,
      tomadaAt: ahora,
      ultimo: f.ultimo,
    }));
  }

  /** Califica una toma; dice también si el resto de la pasada debe soltarse. */
  private async calificarSinErrores(toma: Toma): Promise<[ResultadoCalificacion, boolean]> {
    try {
      return [await this.calificar(toma), false];
    } catch (error) {
      const codigo = ErrorDeIA.esInstancia(error)
        ? error.codigo
        : this.apagado.signal.aborted
          ? 'CANCELADA'
          : 'INTERNO';
      // Solo el código y el nombre del error: el mensaje podría traer datos de la conexión.
      const evento = {
        evento: 'evaluador.fallo',
        conversacion: toma.conversacionId,
        codigo,
        error: error instanceof Error ? error.name : 'desconocido',
      };
      if (codigo === 'INTERNO') this.registro.error(evento);
      else this.registro.warn(evento);
      const cortar = CORTAN_LA_PASADA.has(codigo);
      return [await this.soltar(toma, codigo, !cortar), cortar];
    }
  }

  private async leer(conversacionId: string) {
    const [mensajes, votos, cotizaciones] = await Promise.all([
      this.bd.message.findMany({
        where: { conversationId: conversacionId, rol: { in: ['USUARIO', 'ASISTENTE'] } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, rol: true, contenido: true, toolCalls: true, createdAt: true },
      }) as Promise<MensajeLeido[]>,
      this.bd.feedback.findMany({
        where: { conversationId: conversacionId },
        select: { valor: true },
      }),
      this.bd.quote.count({ where: { conversationId: conversacionId } }),
    ]);
    return { mensajes, votos, cotizacion: cotizaciones > 0 };
  }

  /** ¿Se suprimió mientras tanto? Entonces su texto ya no se lee ni se manda a nadie. */
  private async suprimida(conversacionId: string): Promise<boolean> {
    const conv = await this.bd.conversation.findUnique({
      where: { id: conversacionId },
      select: { suprimidaAt: true },
    });
    return !conv || conv.suprimidaAt !== null;
  }

  private async calificar(toma: Toma): Promise<ResultadoCalificacion> {
    const { mensajes, votos, cotizacion } = await this.leer(toma.conversacionId);
    const ultimo = mensajes.at(-1)?.createdAt;
    if (!ultimo) return this.soltar(toma, 'CAMBIO', false);
    toma.ultimo = ultimo;
    const huella = huellaDe(mensajes);

    // Al proveedor no va un correo ni un número largo (ADR-019): ni del cliente ni del asesor,
    // que pudo repetirlos. Primero los del cliente: son los que más importan si hay muchos.
    const ocultar = await crearOcultador(this.bd, [
      ...mensajes.filter((m) => m.rol === 'USUARIO').map((m) => m.contenido),
      ...mensajes.filter((m) => m.rol === 'ASISTENTE').map((m) => m.contenido),
    ]);
    const registros = new Map<number, RegistroDeRespuesta>();
    const paraEvaluar: MensajeParaEvaluar[] = mensajes.map((m, i) => {
      if (m.rol === 'USUARIO') return { rol: 'USUARIO', contenido: ocultar(m.contenido) };
      const registro = registroDeRespuesta(m.toolCalls);
      registros.set(i, registro);
      return { rol: 'ASISTENTE', contenido: ocultar(m.contenido), registro };
    });

    // Justo antes de mandarla: si se suprimió mientras se leía, no sale.
    if (await this.suprimida(toma.conversacionId)) return this.soltar(toma, 'CAMBIO', false);
    const respuesta = await this.ia.gateway.generarTexto('EVALUADOR', {
      conversacionId: toma.conversacionId,
      mensajes: [{ role: 'user', content: transcripcionParaEvaluar(paraEvaluar) }],
      tiempoMaximoMs: this.opciones.tiempoPorConversacionMs,
      senal: this.apagado.signal,
    });
    const calificacion = leerCalificacion(respuesta.texto);
    if (!calificacion) {
      this.registro.warn({
        evento: 'evaluador.respuesta_invalida',
        conversacion: toma.conversacionId,
      });
      return this.soltar(toma, 'RESPUESTA_INVALIDA', true);
    }
    const senales: SenalesConversacion = {
      ...senalesDe(mensajes, registros, votos, cotizacion),
      ...calificacion.senales,
      fallas: fallasDe(calificacion.criterios),
    };
    // El modelo pudo copiar un dato personal pese al prompt: se oculta antes de guardarlo.
    const criterios = Object.fromEntries(
      CRITERIOS_EVALUADOR.map((c) => [
        c,
        { ...calificacion.criterios[c], motivo: ocultar(calificacion.criterios[c].motivo) },
      ]),
    ) as CalificacionEvaluador['criterios'];
    return this.guardar(toma, {
      calificacion: { ...calificacion, criterios, resumen: ocultar(calificacion.resumen) },
      senales,
      huella,
      ultimo,
      promptVersionId: respuesta.promptVersionId ?? null,
      proveedor: respuesta.respondio.proveedor,
      modelo: respuesta.respondio.modelo,
    });
  }

  /**
   * Guarda la calificación si nada cambió desde que se leyó: la conversación se bloquea (la
   * supresión también la bloquea antes de borrar su texto, docs/03 §33) y se vuelve a resumir lo
   * leído. Si llegó otro mensaje o se borró el texto, se descarta. Tampoco se guarda si otra
   * pasada retomó la toma por vencida.
   */
  private async guardar(
    toma: Toma,
    datos: {
      calificacion: CalificacionEvaluador;
      senales: SenalesConversacion;
      huella: string;
      ultimo: Date;
      promptVersionId: string | null;
      proveedor: ProveedorIA;
      modelo: string;
    },
  ): Promise<ResultadoCalificacion> {
    const { calificacion, senales } = datos;
    const puntaje = puntajeGlobal(calificacion.criterios);
    const resultado = await this.bd.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM "Conversation" WHERE id = ${toma.conversacionId}::uuid FOR UPDATE`;
      const ahora = await tx.message.findMany({
        where: { conversationId: toma.conversacionId, rol: { in: ['USUARIO', 'ASISTENTE'] } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, contenido: true },
      });
      if (huellaDe(ahora) !== datos.huella) return 'CAMBIO' as const;
      const motivos = Object.fromEntries(
        CRITERIOS_EVALUADOR.map((c) => [c, calificacion.criterios[c].motivo]),
      );
      const { count } = await tx.conversationEval.updateMany({
        where: { id: toma.evaluacionId, estado: 'EN_CURSO', tomadaAt: toma.tomadaAt },
        data: {
          estado: 'CALIFICADA',
          intentos: 0,
          tomadaAt: null,
          proximoIntentoAt: null,
          error: null,
          hastaMensajeAt: datos.ultimo,
          ...Object.fromEntries(
            CRITERIOS_EVALUADOR.map((c) => [c, calificacion.criterios[c].puntaje]),
          ),
          puntaje: new Prisma.Decimal(puntaje),
          motivos,
          senales: senales as unknown as Prisma.InputJsonValue,
          promptVersionId: datos.promptVersionId,
          proveedor: datos.proveedor,
          modelo: datos.modelo,
          calificadaAt: new Date(),
        },
      });
      if (count === 0) return 'CAMBIO' as const;
      // Con SQL directo para no mover `updatedAt` (Prisma lo pondría al día): la ventana de la
      // pasada y el orden de la lista del panel lo usan como la última actividad.
      await tx.$executeRaw`
        UPDATE "Conversation"
        SET puntaje = ${new Prisma.Decimal(puntaje)}, resumen = ${calificacion.resumen || null}
        WHERE id = ${toma.conversacionId}::uuid`;
      return 'CALIFICADA' as const;
    });
    if (resultado === 'CAMBIO') return this.soltar(toma, 'CAMBIO', false);
    this.registro.log({
      evento: 'evaluador.calificada',
      conversacion: toma.conversacionId,
      puntaje,
      fallas: senales.fallas,
    });
    return resultado;
  }

  /**
   * Suelta la toma. Si `cuentaIntento`, suma un intento fallido (o empieza la cuenta, si la
   * conversación siguió desde el anterior), anota hasta qué mensaje se leyó y fija el próximo
   * intento tras la espera; tras el último no hay próximo hasta que llegue otro mensaje. Si no,
   * queda lista para la siguiente pasada sin tocar la cuenta. Los puntajes de una calificación
   * anterior se conservan, y también el de la conversación.
   */
  private async soltar(
    toma: Toma,
    codigo: string,
    cuentaIntento: boolean,
  ): Promise<ResultadoCalificacion> {
    const o = this.opciones;
    const ahora = new Date();
    const espera = new Date(ahora.getTime() + o.esperaReintentoMs);
    await this.bd.$executeRaw`
      UPDATE "ConversationEval" e
      SET estado = 'FALLIDA', "tomadaAt" = NULL, error = ${codigo}, "updatedAt" = ${ahora},
          intentos = n.intentos,
          "hastaMensajeAt" = CASE WHEN ${cuentaIntento} THEN ${toma.ultimo}::timestamp ELSE e."hastaMensajeAt" END,
          "proximoIntentoAt" = CASE
            WHEN NOT ${cuentaIntento} THEN ${ahora}::timestamp
            WHEN n.intentos < ${o.intentosMaximos} THEN ${espera}::timestamp
            ELSE NULL END
      FROM (
        SELECT id, CASE
                 WHEN NOT ${cuentaIntento} THEN intentos
                 WHEN "hastaMensajeAt" IS NOT DISTINCT FROM ${toma.ultimo}::timestamp THEN intentos + 1
                 ELSE 1 END AS intentos
        FROM "ConversationEval" WHERE id = ${toma.evaluacionId}::uuid
      ) n
      WHERE e.id = n.id AND e.estado = 'EN_CURSO' AND e."tomadaAt" = ${toma.tomadaAt}`;
    if (codigo === 'CAMBIO') return 'CAMBIO';
    return cuentaIntento ? 'FALLIDA' : 'SOLTADA';
  }
}
