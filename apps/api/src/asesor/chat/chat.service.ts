import { IP_EVALUACION } from '../sesion-evaluacion.js';
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  crearDelegacion,
  ErrorDeIA,
  herramientasDe,
  CONTACTO_COMERCIAL,
  iniciarTurno,
  PASOS_ASESOR,
  pareceInyeccion,
  rearmarHistorial,
  TURNOS_HISTORIAL,
  type AgentePreparado,
  type HallazgoSalida,
  type HerramientasAsesor,
  type HerramientasDelegacion,
  type LlamadaDeHerramienta,
  type RegistroDelegacion,
  type TurnoIA,
} from '@interoffice/ai';
import { type ClientePrisma, Prisma } from '@interoffice/db';
import { ErrorApi, ErrorNoDisponible } from '../../comun/error-api.js';
import { uuid7 } from '../../comun/uuid7.js';
import { PRISMA } from '../../configuracion.js';
import { periodos } from '../../gasto/periodos.js';
import { GatewayIaService } from '../../ia/gateway.service.js';
import { MemoriaService } from '../../memoria/memoria.service.js';
import type { SesionValidada } from '../../sesion-cliente/sesion-cliente.service.js';
import { HerramientasAsesorService } from '../herramientas/herramientas-asesor.service.js';
import { idsDeRespuesta } from '../historial/ids-de-respuesta.js';
import { crearOcultador } from './ocultador.js';

/** El motivo de una recomendación que salió en una tarjeta de la respuesta (ADR-043). */
export const MOTIVO_TARJETA = 'tarjeta';

/** El `ipHash` de las sesiones del set dorado (`evaluacion.service`): no es una conexión real. */
export { IP_EVALUACION };

/**
 * El turno del chat del cliente (tarea 5.3, ADR-018): guarda el mensaje, rearma el historial,
 * hace hablar al asesor con las herramientas de la sesión y la delegación, y guarda la respuesta
 * al terminar. La lista de precios no pasa por aquí: va atada a la sesión en las herramientas
 * (ADR-011, ADR-017).
 */

/** Valores provisionales (context/12 B46). */
export const LIMITES_CHAT = {
  largoMensaje: 2000,
  /** Mensajes del cliente por conversación: más, y se pide abrir otra. */
  mensajesPorConversacion: 60,
  pasosAsesor: PASOS_ASESOR,
  /** Tiempo máximo de un turno, con subagentes, reintentos y respaldos. */
  tiempoTurnoMs: 90_000,
  /** Al apagar, lo que se espera a los turnos en curso antes de cortarlos (Docker da 10 s). */
  esperaAlApagarMs: 6_000,
  /**
   * Tokens (entrada + salida) por día de Colombia y por cliente. Que nadie agote solo el
   * presupuesto del mes (provisional, context/12 B51).
   */
  tokensPorDia: 400_000,
  /**
   * Los mismos tokens por conexión (la huella de la IP de la sesión): registrarse con varios
   * documentos no multiplica el cupo. Más alto: una oficina comparte la conexión (provisional,
   * context/12 B51).
   */
  tokensPorDiaConexion: 1_200_000,
} as const;

export interface EntradaTurno {
  conversacionId?: string | undefined;
  mensaje: string;
}

export type HerramientasChat = Pick<
  HerramientasAsesor,
  | 'buscar_productos'
  | 'obtener_producto'
  | 'precio_para_cliente'
  | 'disponibilidad'
  | 'compatibilidad_partes'
  | 'politicas'
> &
  HerramientasDelegacion;

export interface ResumenTurno {
  /** El id del mensaje del asesor que quedó guardado, o null si no se pudo guardar. */
  mensajeId: string | null;
  texto: string;
  /** Si el turno no terminó (el cliente cortó, se acabó el tiempo o falló la IA). */
  interrumpido: boolean;
  /** Las llamadas del asesor (no de los subagentes) a sus herramientas. */
  llamadas: LlamadaDeHerramienta[];
  subagentes: RegistroDelegacion[];
  /** Lo que el guardián de la salida corrigió o advirtió (ADR-019). */
  hallazgos: HallazgoSalida[];
  tokensEntrada: number;
  tokensSalida: number;
}

export interface TurnoEnCurso {
  conversacionId: string;
  /**
   * El id con que se guardará la respuesta del asesor: la web lo recibe al empezar, para
   * calificarla (6.4). Se guarda aunque el turno se corte, con el texto vacío.
   */
  mensajeId: string;
  promptVersionId: string;
  ia: TurnoIA;
  /** Se cumple cuando la respuesta quedó guardada. No falla. */
  fin: Promise<ResumenTurno>;
}

const MENSAJE_OCUPADO =
  'El asesor todavía está respondiendo su mensaje anterior. Espere un momento.';

/** Lo que ve el cliente si la IA está detenida por el tope de gasto del mes (tarea 5.5). */
export const MENSAJE_ASESOR_NO_DISPONIBLE =
  `El asesor no está disponible en este momento. Para cotizar, contacte a comercial. ` +
  CONTACTO_COMERCIAL;

/** Lo que ve el cliente al agotar el cupo diario de tokens (context/12 B51). */
export const MENSAJE_CUPO_DIARIO =
  `Por hoy se alcanzó el límite de uso del asesor. Puede seguir mañana o contactar a comercial. ` +
  CONTACTO_COMERCIAL;

@Injectable()
export class ChatService implements BeforeApplicationShutdown {
  private readonly registro = new Logger(ChatService.name);
  /**
   * Sesiones con un turno en curso (uno a la vez por sesión) y su conversación, nula mientras
   * se crea una nueva: así «Conversaciones» no pasa a otra sesión una conversación que se está
   * contestando (ADR-037). Vive en la memoria del proceso: vale mientras la API corra en una
   * sola instancia (docs/03 §25).
   */
  private readonly ocupadas = new Map<string, string | null>();
  /** Los guardados pendientes (para las pruebas y el apagado). */
  private readonly pendientes = new Set<Promise<ResumenTurno>>();
  /** El turno en curso de cada sesión (su respuesta y su guardado), para quien deba esperarlo. */
  private readonly turnos = new Map<string, { mensajeId: string; fin: Promise<ResumenTurno> }>();
  /** Corta los turnos en curso al apagar, para que se guarden como interrumpidos. */
  private readonly apagado = new AbortController();

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(GatewayIaService) private readonly ia: GatewayIaService,
    @Inject(HerramientasAsesorService) private readonly herramientas: HerramientasAsesorService,
    @Inject(MemoriaService) private readonly memoria: MemoriaService,
  ) {}

  /** El contacto de comercial que rige (Configuración). */
  contacto(): Promise<string> {
    return this.ia.contactoVigente();
  }

  /** Espera a que se guarden las respuestas en curso. */
  async enCurso(): Promise<void> {
    await Promise.all([...this.pendientes]);
  }

  /**
   * Espera, a lo sumo `maximoMs`, a que se guarde la respuesta `mensajeId` si es la del turno en
   * curso de la sesión; si no, vuelve enseguida. La web ve el final del flujo un instante antes
   * de que la respuesta quede en la BD; quien la califica enseguida espera aquí en vez de
   * recibir un 404. Devuelve si hubo que esperar.
   */
  async esperarGuardado(sesionId: string, mensajeId: string, maximoMs: number): Promise<boolean> {
    const turno = this.turnos.get(sesionId);
    if (turno?.mensajeId !== mensajeId) return false;
    let reloj: NodeJS.Timeout | undefined;
    const plazo = new Promise<void>((resolver) => {
      reloj = setTimeout(resolver, maximoMs);
    });
    await Promise.race([turno.fin, plazo]);
    clearTimeout(reloj);
    return true;
  }

  /**
   * Antes de cerrar la BD (`onApplicationShutdown`): deja terminar los turnos en curso un rato
   * y luego los corta, para que cada uno quede guardado (interrumpido) y no a medias.
   */
  async beforeApplicationShutdown(): Promise<void> {
    if (this.pendientes.size === 0) return;
    let reloj: NodeJS.Timeout | undefined;
    const espera = new Promise<void>((resolver) => {
      reloj = setTimeout(resolver, LIMITES_CHAT.esperaAlApagarMs);
    });
    await Promise.race([this.enCurso(), espera]);
    clearTimeout(reloj);
    this.apagado.abort(new Error('La API se está apagando.'));
    await this.enCurso();
  }

  /**
   * Abre un turno. Lo que falla antes de hablar con el modelo (conversación ajena, tope de
   * mensajes, asesor sin configurar, otro turno en curso) es un error HTTP normal.
   */
  async iniciar(
    sesion: SesionValidada,
    entrada: EntradaTurno,
    senal: AbortSignal,
  ): Promise<TurnoEnCurso> {
    if (this.ocupadas.has(sesion.id)) throw new ErrorApi(409, 'turno_en_curso', MENSAJE_OCUPADO);
    this.ocupadas.set(sesion.id, entrada.conversacionId ?? null);
    try {
      return await this.abrir(sesion, entrada, senal);
    } catch (error) {
      this.ocupadas.delete(sesion.id);
      throw error;
    }
  }

  /** Si alguna sesión está contestando en esta conversación (ADR-037). */
  conversacionEnCurso(id: string): boolean {
    for (const conversacion of this.ocupadas.values()) if (conversacion === id) return true;
    return false;
  }

  private async abrir(
    sesion: SesionValidada,
    entrada: EntradaTurno,
    senal: AbortSignal,
  ): Promise<TurnoEnCurso> {
    // Con la IA detenida por el tope no se abre una conversación que nadie va a contestar.
    if (await this.ia.detenida()) {
      throw new ErrorNoDisponible('asesor_no_disponible', MENSAJE_ASESOR_NO_DISPONIBLE);
    }
    await this.exigirCupoDiario(sesion);
    const conversacionId = await this.conversacion(sesion, entrada.conversacionId);
    this.ocupadas.set(sesion.id, conversacionId);
    let asesor: AgentePreparado;
    try {
      asesor = await this.preparar('ASESOR', conversacionId);
    } catch (error) {
      // Sin asesor no queda una conversación vacía que nadie usó.
      if (entrada.conversacionId === undefined) {
        await this.bd.conversation.delete({ where: { id: conversacionId } });
      }
      throw error;
    }

    const guardados = await this.bd.message.findMany({
      where: { conversationId: conversacionId },
      orderBy: { createdAt: 'desc' },
      // Alcanza para la ventana del historial: un turno es un mensaje y una respuesta.
      take: TURNOS_HISTORIAL * 2 + 2,
      select: { rol: true, contenido: true, toolCalls: true },
    });
    // Lo que escribió el cliente se guarda tal cual; al proveedor va sin correos ni números
    // largos, salvo los códigos de producto que existen (ADR-019).
    const ocultar = await this.ocultador([
      entrada.mensaje,
      ...guardados.filter((m) => m.rol === 'USUARIO').map((m) => m.contenido),
    ]);
    // Copia: `guardados` sigue del más nuevo al más viejo (la memoria busca el anterior).
    const historial = rearmarHistorial(
      [...guardados]
        .reverse()
        .map((m) => (m.rol === 'USUARIO' ? { ...m, contenido: ocultar(m.contenido) } : m)),
    );
    await this.bd.message.create({
      data: { conversationId: conversacionId, rol: 'USUARIO', contenido: entrada.mensaje },
    });
    if (pareceInyeccion(entrada.mensaje)) {
      // Sin el texto: solo que pasó, para medirlo. No se bloquea (el guardián cubre la salida).
      this.registro.warn({ evento: 'ia.posible_inyeccion', conversacion: conversacionId });
    }

    const subagentes: RegistroDelegacion[] = [];
    // Las búsquedas de los subagentes también se cargan al asesor (comparten las herramientas).
    const deSesion = this.herramientas.paraSesion(sesion, { agente: 'ASESOR', conversacionId });
    const herramientas: HerramientasChat = {
      ...herramientasDe('ASESOR', deSesion),
      ...crearDelegacion({
        preparar: (agente) => this.preparar(agente, conversacionId),
        herramientas: deSesion,
        productosPorId: (ids) => this.herramientas.productosPorId(ids),
        productosPorReferencia: (refs) => this.herramientas.productosPorReferencia(refs),
        // Solo la clase del error: el de Prisma trae la consulta.
        alFallarRevision: (error) => {
          this.registro.warn({
            evento: 'ia.revision_items_fallo',
            error: error instanceof Error ? error.name : 'desconocido',
          });
        },
        alDelegar: (registro) => {
          subagentes.push(registro);
          if (registro.error) {
            this.registro.warn({
              evento: 'ia.subagente_fallo',
              agente: registro.agente,
              codigo: registro.error,
            });
          }
        },
      }),
    };

    // La memoria de casos (7.5) busca con lo que escribió el cliente, ya sin datos personales:
    // el mensaje y el anterior, que suele decir qué busca cuando el último solo lo precisa.
    // `guardados` va del más nuevo al más viejo: el primero del cliente es su mensaje anterior.
    const anterior = guardados.find((m) => m.rol === 'USUARIO')?.contenido;
    const [configs, ejemplos] = await Promise.all([
      Promise.all(
        (['REPUESTOS', 'COTIZADOR'] as const).map((agente) => this.ia.configuracion(agente)),
      ),
      this.memoria.ejemplosPara(
        [anterior === undefined ? '' : ocultar(anterior), ocultar(entrada.mensaje)],
        conversacionId,
      ),
    ]);
    // El asesor lee lo que responden sus subagentes: tampoco puede repetir sus prompts.
    const promptsProtegidos = configs.flatMap((config) =>
      config?.prompt ? [config.prompt.contenido] : [],
    );

    const contacto = await this.ia.contactoVigente();
    const ia = iniciarTurno({
      agente: asesor,
      contacto,
      promptsProtegidos,
      historial,
      mensaje: ocultar(entrada.mensaje),
      herramientas,
      ...(ejemplos ? { ejemplos: ejemplos.bloque } : {}),
      pasos: LIMITES_CHAT.pasosAsesor,
      abortSignal: AbortSignal.any([
        senal,
        this.apagado.signal,
        AbortSignal.timeout(LIMITES_CHAT.tiempoTurnoMs),
      ]),
      // Sin el error: puede traer el cuerpo enviado al proveedor (la conversación).
      alFallar: (error) => {
        this.registro.warn({
          evento: 'ia.chat_error',
          codigo: ErrorDeIA.esInstancia(error) ? error.codigo : 'PROVEEDOR',
        });
      },
    });

    const mensajeId = uuid7();
    const fin = this.guardarAlTerminar(sesion, conversacionId, mensajeId, asesor, ia, {
      subagentes,
      casos: ejemplos?.ids ?? [],
    });
    this.pendientes.add(fin);
    this.turnos.set(sesion.id, { mensajeId, fin });
    void fin.finally(() => {
      this.pendientes.delete(fin);
      if (this.turnos.get(sesion.id)?.fin === fin) this.turnos.delete(sesion.id);
    });
    return {
      conversacionId,
      mensajeId,
      promptVersionId: asesor.promptVersionId,
      ia,
      fin,
    };
  }

  /** Oculta los datos personales de los textos, salvo los códigos del catálogo (ADR-019). */
  private ocultador(textos: readonly string[]): Promise<(texto: string) => string> {
    return crearOcultador(this.bd, textos);
  }

  /**
   * El cupo diario de tokens (context/12 B51): lo gastado hoy por el cliente, que entró con su
   * contraseña (ADR-036), en todas sus sesiones; y lo gastado hoy desde la misma conexión, en
   * las sesiones de cualquier cliente: el registro no verifica nada más que el documento, y
   * varias cuentas no deben multiplicar el cupo. Cuenta todo menos lo que gastan el evaluador al
   * calificar la conversación (7.1) y el optimizador: no es del cliente. Un agente nuevo que
   * converse cuenta sin tocar esto. Solo cuenta el gasto de conversaciones que siguen en la BD.
   * Las sesiones del set dorado (`ipHash` 'evaluacion', 5.3) comparten una sola «conexión» y no
   * tienen cupo por conexión: una corrida no debe fallar por limpiezas que no se completaron.
   */
  private async exigirCupoDiario(sesion: SesionValidada): Promise<void> {
    const p = periodos(new Date());
    const [fila] = await this.bd.$queryRaw<{ cliente: bigint; conexion: bigint }[]>`
      WITH propia AS (SELECT "ipHash" FROM "ClientSession" WHERE id = ${sesion.id}::uuid)
      SELECT
        coalesce(sum(u."tokensIn" + u."tokensOut")
          FILTER (WHERE s."clientId" = ${sesion.clienteVerificadoId}::uuid), 0)::bigint AS cliente,
        coalesce(sum(u."tokensIn" + u."tokensOut")
          FILTER (WHERE s."ipHash" = (SELECT "ipHash" FROM propia)
            AND s."ipHash" <> ${IP_EVALUACION}), 0)::bigint AS conexion
      FROM "UsageEvent" u
      JOIN "Conversation" c ON c.id = u."conversationId"
      JOIN "ClientSession" s ON s.id = c."clientSessionId"
      WHERE u."createdAt" >= ${p.inicioHoy} AND u."createdAt" < ${p.finHoy}
        AND (s."clientId" = ${sesion.clienteVerificadoId}::uuid
          OR s."ipHash" = (SELECT "ipHash" FROM propia))
        AND u.agente NOT IN ('EVALUADOR', 'OPTIMIZADOR')`;
    const cliente = Number(fila?.cliente ?? 0);
    const conexion = Number(fila?.conexion ?? 0);
    if (cliente < LIMITES_CHAT.tokensPorDia && conexion < LIMITES_CHAT.tokensPorDiaConexion) {
      return;
    }
    this.registro.warn({
      evento: 'chat.cupo_diario',
      sesion: sesion.id,
      por: cliente >= LIMITES_CHAT.tokensPorDia ? 'cliente' : 'conexion',
    });
    throw new ErrorApi(429, 'cupo_diario', MENSAJE_CUPO_DIARIO);
  }

  /** La conversación de la sesión, o una nueva si no se pidió ninguna. */
  private async conversacion(sesion: SesionValidada, id: string | undefined): Promise<string> {
    if (id === undefined) {
      const lista = await this.bd.priceList.findUniqueOrThrow({
        where: { id: sesion.priceListId },
        select: { numero: true },
      });
      const nueva = await this.bd.conversation.create({
        data: { clientSessionId: sesion.id, priceListNumero: lista.numero },
        select: { id: true },
      });
      return nueva.id;
    }
    // Una conversación de otra sesión, cerrada o inexistente responde igual: 404.
    const actual = await this.bd.conversation.findFirst({
      where: { id, clientSessionId: sesion.id, estado: 'ACTIVA' },
      select: { id: true, _count: { select: { mensajes: { where: { rol: 'USUARIO' } } } } },
    });
    if (!actual)
      throw new ErrorApi(404, 'no_encontrado', 'La conversación no existe o ya terminó.');
    if (actual._count.mensajes >= LIMITES_CHAT.mensajesPorConversacion) {
      throw new ErrorApi(
        409,
        'conversacion_llena',
        'Esta conversación llegó a su límite de mensajes. Inicie una nueva.',
      );
    }
    return actual.id;
  }

  private async preparar(
    agente: 'ASESOR' | 'REPUESTOS' | 'COTIZADOR',
    conversacionId: string,
  ): Promise<AgentePreparado> {
    try {
      return await this.ia.gateway.preparar(agente, { conversacionId });
    } catch (error) {
      if (!ErrorDeIA.esInstancia(error)) throw error;
      // El tope de gasto no es una falla: ya lo avisó el gateway (`ia.presupuesto`).
      if (error.codigo !== 'PRESUPUESTO') {
        this.registro.error({ evento: 'ia.chat_sin_agente', agente, codigo: error.codigo });
      }
      // Para el asesor es un 503: al tope, con un mensaje que dice a quién acudir; si no, el
      // genérico de los 5xx. En un subagente, la delegación lo convierte en NO_DISPONIBLE.
      if (agente === 'ASESOR' && error.codigo === 'PRESUPUESTO') {
        throw new ErrorNoDisponible('asesor_no_disponible', MENSAJE_ASESOR_NO_DISPONIBLE);
      }
      if (agente === 'ASESOR') throw new ServiceUnavailableException();
      throw error;
    }
  }

  /** Espera el final del flujo y guarda la respuesta del asesor. Nunca falla. */
  private async guardarAlTerminar(
    sesion: SesionValidada,
    conversacionId: string,
    mensajeId: string,
    asesor: AgentePreparado,
    ia: TurnoIA,
    { subagentes, casos }: { subagentes: RegistroDelegacion[]; casos: string[] },
  ): Promise<ResumenTurno> {
    // Los casos de la memoria que vio el asesor (7.5): solo si hubo.
    const memoria = casos.length > 0 ? { casos } : {};
    const tokensSub = () => ({
      entrada: subagentes.reduce((s, r) => s + r.tokensEntrada, 0),
      salida: subagentes.reduce((s, r) => s + r.tokensSalida, 0),
    });
    let resumen: ResumenTurno;
    let toolCalls: Prisma.InputJsonValue;
    try {
      const turno = await ia.fin;
      const sub = tokensSub();
      resumen = {
        mensajeId: null,
        texto: turno.texto,
        interrumpido: false,
        llamadas: turno.llamadas,
        subagentes,
        hallazgos: turno.hallazgos,
        tokensEntrada: turno.tokensEntrada + sub.entrada,
        tokensSalida: turno.tokensSalida + sub.salida,
      };
      toolCalls = JSON.parse(
        JSON.stringify({
          promptVersionId: asesor.promptVersionId,
          ...memoria,
          mensajes: turno.mensajes,
          subagentes,
          guardian: turno.hallazgos,
        }),
      ) as Prisma.InputJsonValue;
      if (turno.hallazgos.length > 0) {
        this.registro.warn({
          evento: 'ia.guardian',
          conversacion: conversacionId,
          hallazgos: turno.hallazgos,
        });
      }
    } catch {
      // Cortado: el cliente cerró, se acabó el tiempo o la IA falló. Se guarda que pasó, sin
      // un texto a medias que el historial pudiera tomar por respuesta.
      const sub = tokensSub();
      resumen = {
        mensajeId: null,
        texto: '',
        interrumpido: true,
        llamadas: [],
        subagentes,
        hallazgos: [],
        tokensEntrada: sub.entrada,
        tokensSalida: sub.salida,
      };
      toolCalls = JSON.parse(
        JSON.stringify({
          promptVersionId: asesor.promptVersionId,
          ...memoria,
          interrumpido: true,
          subagentes,
        }),
      ) as Prisma.InputJsonValue;
    }
    try {
      const fila = await this.bd.message.create({
        data: {
          id: mensajeId,
          conversationId: conversacionId,
          rol: 'ASISTENTE',
          contenido: resumen.texto,
          toolCalls,
          tokensIn: resumen.tokensEntrada,
          tokensOut: resumen.tokensSalida,
        },
        select: { id: true },
      });
      resumen.mensajeId = fila.id;
      if (!resumen.interrumpido)
        await this.guardarRecomendaciones(conversacionId, toolCalls, resumen.texto);
    } catch (error) {
      this.registro.error({
        evento: 'chat.respuesta_sin_guardar',
        conversacion: conversacionId,
        error: error instanceof Error ? error.name : 'desconocido',
      });
    } finally {
      this.ocupadas.delete(sesion.id);
    }
    return resumen;
  }

  /**
   * Los productos que Offi mostró en tarjetas en esta respuesta, con la misma regla de la web
   * (`idsParaTarjetas`), quedan en `Recommendation` (etapa 8, ADR-043): así se compara lo que
   * recomienda con lo que se termina cotizando. Solo productos (un paquete no tiene fila ahí).
   * Si falla, la respuesta ya quedó guardada: es un dato para el tablero.
   */
  private async guardarRecomendaciones(
    conversacionId: string,
    toolCalls: Prisma.InputJsonValue,
    texto: string,
  ) {
    try {
      const ids = idsDeRespuesta(toolCalls, texto);
      if (ids.length === 0) return;
      const productos = await this.bd.product.findMany({
        where: { id: { in: ids } },
        select: { id: true },
      });
      const existentes = new Set(productos.map((p) => p.id));
      await this.bd.recommendation.createMany({
        data: ids
          .filter((id) => existentes.has(id))
          .map((productId) => ({
            conversationId: conversacionId,
            productId,
            motivo: MOTIVO_TARJETA,
          })),
      });
    } catch (error) {
      this.registro.warn({
        evento: 'chat.recomendaciones_sin_guardar',
        conversacion: conversacionId,
        error: error instanceof Error ? error.name : 'desconocido',
      });
    }
  }
}
