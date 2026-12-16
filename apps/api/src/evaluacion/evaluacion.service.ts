import { randomBytes, randomInt } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ResumenTurno } from '../asesor/chat/chat.service.js';
import { ChatService, IP_EVALUACION } from '../asesor/chat/chat.service.js';
import type { ClientePrisma, Prisma } from '@interoffice/db';
import { PRISMA } from '../configuracion.js';
import { huellaMemoria } from '../memoria/huella.js';
import { GatewayIaService, type PromptSustituto } from '../ia/gateway.service.js';
import type { SesionValidada } from '../sesion-cliente/sesion-cliente.service.js';
import {
  calificar,
  type Calificacion,
  type LineaObservada,
  puntaje,
  type TurnoObservado,
} from './calificar.js';
import {
  AGENTES_CONVERSACIONALES,
  type AgenteConversacional,
  type AgenteOptimizable,
} from '@interoffice/ai';
import { esquemaReporte, type ModeloReporte, type Reporte } from './reporte.js';
import {
  type CasoDorado,
  huellaSetDorado,
  PUNTAJE_MINIMO,
  SET_DORADO,
  VERSION_SET_DORADO,
} from './set-dorado.js';

/**
 * Corre el set dorado contra el chat de verdad (tarea 5.3, ADR-018): cada caso en una sesión
 * efímera de la lista que pide, los turnos uno tras otro por el mismo `ChatService` del cliente,
 * y al final el carrito. Lo que gasta se mide como cualquier conversación (`UsageEvent`); las
 * conversaciones, la sesión y el cliente de la lista 2 se borran al terminar (el gasto queda,
 * sin conversación). El resultado se guarda en `EvalRun` contra el prompt activo del asesor,
 * con la versión y la huella del set y los modelos de los agentes (tarea 7.2, ADR-026).
 *
 * Si una corrida anterior murió sin limpiar (se cayó el proceso), lo que dejó se borra al
 * empezar la siguiente: los clientes y las sesiones de la evaluación con más de un día.
 * El inicio y el final quedan en la auditoría.
 */

export interface ResultadoCaso extends Calificacion {
  id: string;
  titulo: string;
  turnos: {
    cliente: string;
    asesor: string;
    /** `AGENTE:herramienta {entrada}`, con la entrada recortada (para revisar el caso). */
    herramientas: string[];
  }[];
  carrito: LineaObservada[];
  tokensEntrada: number;
  tokensSalida: number;
  /** Si el caso no se pudo correr (p. ej. el asesor sin configurar). */
  error?: string;
}

export interface ResultadoEvaluacion {
  evalRunId: string | null;
  promptVersionId: string | null;
  puntaje: number;
  aprobado: boolean;
  casos: ResultadoCaso[];
  /** Lo que se compara con otra corrida (sin los textos de las conversaciones). */
  reporte: Reporte;
}

export interface OpcionesEvaluacion {
  /** Solo estos casos (por id). Por defecto, todos. */
  casos?: readonly string[];
  /** Casos a la vez, cada uno en su sesión. Por defecto 3. */
  concurrencia?: number;
  /** No guardar el `EvalRun` (para probar casos sueltos). */
  sinGuardar?: boolean;
  /**
   * Tope de tokens de la corrida: al pasarlo no se empiezan más casos (los que van terminan). La
   * BD desechable del flujo de CI no tiene precios ni tope de gasto (docs/03 §34).
   */
  topeTokens?: number;
  /** Se consulta antes de cada caso: con `true` no se empiezan más (el optimizador, al 80 %). */
  debeParar?: () => Promise<boolean>;
  /** Se llama al terminar cada caso. */
  alTerminarCaso?: (resultado: ResultadoCaso) => void;
  /**
   * Corre con este prompt en lugar del activo de su agente (la propuesta del optimizador, tarea
   * 7.3, ADR-027). La corrida se guarda contra el candidato y nunca sirve de base.
   */
  candidato?: CandidatoEvaluacion;
  /**
   * Prompts fijos durante toda la corrida, en lugar de leer los activos en cada llamada: los que
   * leyó el optimizador al empezar, para que un cambio del admin a mitad de la corrida no la
   * contamine. El candidato gana sobre el fijo de su agente.
   */
  fijos?: readonly CandidatoEvaluacion[];
}

export interface CandidatoEvaluacion {
  agente: AgenteOptimizable;
  promptVersionId: string;
  contenido: string;
}

const VIGENCIA_SESION_MS = 60 * 60 * 1000;
/** Lo que deja una corrida que murió se reconoce por esto (y por ser más viejo que un día). */
const NOMBRE_CLIENTE = 'Evaluación del set dorado';
const CORREO_CLIENTE = 'set-dorado@evaluacion.invalid';
/** Las sesiones de la evaluación se reconocen por él (la memoria no acepta sus conversaciones). */
export const PREFIJO_SESION = 'evaluacion:';
const EDAD_HUERFANO_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class EvaluacionService {
  private readonly registro = new Logger(EvaluacionService.name);
  /** Corta los casos en curso (Ctrl+C): cada uno limpia lo suyo al salir. */
  private readonly cancelacion = new AbortController();

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(ChatService) private readonly chat: ChatService,
    @Inject(GatewayIaService) private readonly ia: GatewayIaService,
  ) {}

  async evaluar(
    opciones: OpcionesEvaluacion = {},
    set: readonly CasoDorado[] = SET_DORADO,
  ): Promise<ResultadoEvaluacion> {
    const casos = opciones.casos ? set.filter((c) => opciones.casos?.includes(c.id)) : set;
    const desconocidos = (opciones.casos ?? []).filter((id) => !set.some((c) => c.id === id));
    if (desconocidos.length > 0) throw new Error(`Casos desconocidos: ${desconocidos.join(', ')}`);

    const listas = await this.listas();
    const leidos = await this.modelos();
    const { modelos, memoria } = leidos;
    // Con prompts fijos, el reporte dice cuáles se usaron (el candidato no cuenta: va aparte).
    const fijos = new Map(
      (opciones.fijos ?? []).map((f) => [f.agente as string, f.promptVersionId]),
    );
    const prompts = leidos.prompts.map((p) => ({
      agente: p.agente,
      promptVersionId: fijos.get(p.agente) ?? p.promptVersionId,
    }));
    await this.limpiarHuerfanos();
    const candidato = opciones.candidato;
    await this.auditar('evaluacion.iniciada', {
      casos: casos.length,
      ...(candidato
        ? { candidato: { agente: candidato.agente, promptVersionId: candidato.promptVersionId } }
        : {}),
    });
    // En el orden del set, no en el de terminación.
    const resultados: (ResultadoCaso & { promptVersionId: string | null })[] = [];
    let siguiente = 0;
    let gastados = 0;
    let detenidaPorTope = false;
    const concurrencia = Math.max(1, Math.min(opciones.concurrencia ?? 3, 10));
    // allSettled: si un trabajador falla, los otros terminan (y limpian) antes de seguir.
    const correr = () =>
      Promise.allSettled(
        Array.from({ length: Math.min(concurrencia, casos.length) }, async () => {
          for (let i = siguiente++; i < casos.length; i = siguiente++) {
            if (this.cancelacion.signal.aborted) return;
            if (
              (opciones.topeTokens !== undefined && gastados >= opciones.topeTokens) ||
              (await opciones.debeParar?.())
            ) {
              detenidaPorTope = true;
              return;
            }
            const resultado = await this.correrCaso(casos[i] as CasoDorado, listas);
            gastados += resultado.tokensEntrada + resultado.tokensSalida;
            resultados[i] = resultado;
            opciones.alTerminarCaso?.(resultado);
          }
        }),
      );
    const sustitutos = new Map<AgenteOptimizable, PromptSustituto>();
    for (const p of [...(opciones.fijos ?? []), ...(candidato ? [candidato] : [])]) {
      sustitutos.set(p.agente, { id: p.promptVersionId, contenido: p.contenido });
    }
    const trabajadores =
      sustitutos.size > 0 ? await this.ia.conPromptsSustitutos(sustitutos, correr) : await correr();
    const fallo = trabajadores.find((t) => t.status === 'rejected');
    if (fallo) {
      const error: unknown = fallo.reason;
      await this.auditar('evaluacion.fallida', {
        terminados: resultados.filter(Boolean).length,
        error: error instanceof Error ? error.name : 'Error',
      });
      throw error;
    }
    if (this.cancelacion.signal.aborted) {
      await this.auditar('evaluacion.cancelada', { terminados: resultados.filter(Boolean).length });
      throw new EvaluacionCancelada();
    }

    // Sin huecos: con el tope, los casos que no alcanzaron a empezar no están.
    const corridos = resultados.filter(Boolean);
    if (detenidaPorTope) {
      this.registro.warn({
        evento: 'evaluacion.tope_tokens',
        corridos: corridos.length,
        casos: casos.length,
      });
    }
    const valor = puntaje(corridos);
    // Con un candidato de otro agente, el chat informa el prompt del asesor: la corrida es del
    // candidato.
    const promptVersionId =
      candidato?.promptVersionId ??
      corridos.find((r) => r.promptVersionId)?.promptVersionId ??
      null;
    const sinVersion = corridos.map(({ promptVersionId: _, ...resto }) => resto);
    // Solo una corrida del set entero sirve de base por defecto (`ultimoReporte`). La huella es
    // la del set entero, también con `--casos`: los casos que no se corrieron salen en la
    // comparación como «solo en la base».
    const completa = set === SET_DORADO && sinVersion.length === set.length;
    const reporte: Reporte = {
      versionSet: VERSION_SET_DORADO,
      completa,
      huellaSet: huellaSetDorado(set),
      fecha: new Date().toISOString(),
      puntaje: valor,
      minimo: PUNTAJE_MINIMO,
      aprobado: valor >= PUNTAJE_MINIMO,
      promptVersionId,
      modelos,
      prompts,
      memoria,
      casos: sinVersion.map((c) => ({
        id: c.id,
        titulo: c.titulo,
        aprobado: c.aprobado,
        fallas: c.fallas,
        tokensEntrada: c.tokensEntrada,
        tokensSalida: c.tokensSalida,
        ...(c.error ? { error: c.error } : {}),
      })),
    };
    let evalRunId: string | null = null;
    if (!opciones.sinGuardar && promptVersionId) {
      const fila = await this.bd.evalRun.create({
        data: {
          promptVersionId,
          puntaje: valor,
          // Un set propio (las pruebas) no es ninguna versión del set dorado.
          versionSet: set === SET_DORADO ? VERSION_SET_DORADO : null,
          resultados: JSON.parse(
            JSON.stringify({
              total: sinVersion.length,
              // Lo que lee `ultimoReporte`: la corrida entera con los prompts activos. La de un
              // candidato no sirve de base, aunque corra todos los casos.
              completa: completa && !candidato,
              ...(candidato ? { candidato: { agente: candidato.agente } } : {}),
              ...(detenidaPorTope ? { detenidaPorTope } : {}),
              versionSet: VERSION_SET_DORADO,
              huellaSet: reporte.huellaSet,
              modelos,
              prompts,
              memoria,
              casos: sinVersion,
            }),
          ) as Prisma.InputJsonValue,
        },
        select: { id: true },
      });
      evalRunId = fila.id;
    }
    await this.auditar('evaluacion.terminada', {
      casos: sinVersion.length,
      puntaje: valor,
      evalRunId,
      ...(detenidaPorTope ? { detenidaPorTope } : {}),
    });
    return {
      evalRunId,
      promptVersionId,
      puntaje: valor,
      aprobado: valor >= PUNTAJE_MINIMO,
      casos: sinVersion,
      reporte,
    };
  }

  /**
   * La corrida completa guardada más reciente de esta versión del set, como reporte, para
   * comparar (la base por defecto de `evaluar --reporte`): una corrida con `--casos` no sirve de
   * base. Sin ella, o si no se lee, `null`.
   */
  async ultimoReporte(excluir?: string | null): Promise<Reporte | null> {
    const fila = await this.bd.evalRun.findFirst({
      where: {
        versionSet: VERSION_SET_DORADO,
        resultados: { path: ['completa'], equals: true },
        ...(excluir ? { id: { not: excluir } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      select: { puntaje: true, promptVersionId: true, resultados: true, createdAt: true },
    });
    if (!fila) return null;
    const guardado = fila.resultados as {
      huellaSet?: unknown;
      modelos?: unknown;
      prompts?: unknown;
      memoria?: unknown;
      casos?: unknown;
    } | null;
    const puntaje = fila.puntaje.toNumber();
    const leido = esquemaReporte.safeParse({
      versionSet: VERSION_SET_DORADO,
      huellaSet: guardado?.huellaSet,
      fecha: fila.createdAt.toISOString(),
      puntaje,
      minimo: PUNTAJE_MINIMO,
      aprobado: puntaje >= PUNTAJE_MINIMO,
      promptVersionId: fila.promptVersionId,
      completa: true,
      modelos: guardado?.modelos,
      ...(guardado?.prompts === undefined ? {} : { prompts: guardado.prompts }),
      ...(guardado?.memoria === undefined ? {} : { memoria: guardado.memoria }),
      casos: Array.isArray(guardado?.casos)
        ? guardado.casos.map((c: Record<string, unknown>) => ({
            id: c['id'],
            titulo: c['titulo'],
            aprobado: c['aprobado'],
            fallas: c['fallas'],
            tokensEntrada: c['tokensEntrada'],
            tokensSalida: c['tokensSalida'],
            ...(typeof c['error'] === 'string' ? { error: c['error'] } : {}),
          }))
        : undefined,
    });
    return leido.success ? leido.data : null;
  }

  /**
   * Proveedor, modelo y prompt activo de los agentes del chat al empezar la corrida, y la huella
   * de la memoria de casos (para comparar). Con un candidato, el prompt es el activo, no el
   * sustituto.
   */
  async modelos(): Promise<{
    modelos: ModeloReporte[];
    prompts: { agente: AgenteConversacional; promptVersionId: string }[];
    memoria: string;
  }> {
    const filas = await this.bd.agentConfig.findMany({
      where: { agente: { in: [...AGENTES_CONVERSACIONALES] } },
      select: { agente: true, proveedor: true, modelo: true, promptVersionId: true },
      orderBy: { agente: 'asc' },
    });
    const conversacionales: readonly string[] = AGENTES_CONVERSACIONALES;
    const propias = filas.flatMap((f) =>
      conversacionales.includes(f.agente)
        ? [{ ...f, agente: f.agente as AgenteConversacional }]
        : [],
    );
    return {
      modelos: propias.map((f) => ({ agente: f.agente, proveedor: f.proveedor, modelo: f.modelo })),
      prompts: propias.flatMap((f) =>
        f.promptVersionId ? [{ agente: f.agente, promptVersionId: f.promptVersionId }] : [],
      ),
      memoria: await huellaMemoria(this.bd),
    };
  }

  /**
   * Corta la corrida: los casos en curso se interrumpen y limpian; los demás no empiezan. Es
   * para la consola (un proceso, una corrida): después, este servicio ya no corre más casos.
   */
  cancelar(): void {
    this.cancelacion.abort();
  }

  /**
   * Borra lo que dejó una corrida que murió sin limpiar (más de un día de viejo). Se borran las
   * conversaciones antes que la sesión; una que haya quedado sin sesión (`clientSessionId` en
   * null) no se distingue de la de un cliente real y no se toca.
   */
  private async limpiarHuerfanos(): Promise<void> {
    const antes = new Date(Date.now() - EDAD_HUERFANO_MS);
    const clientes = await this.bd.client.findMany({
      where: {
        esPrueba: true,
        nombre: NOMBRE_CLIENTE,
        email: CORREO_CLIENTE,
        createdAt: { lt: antes },
      },
      select: { id: true },
    });
    const sesiones = await this.bd.clientSession.findMany({
      where: {
        tokenHash: { startsWith: PREFIJO_SESION },
        createdAt: { lt: antes },
        OR: [{ clientId: null }, { clientId: { in: clientes.map((c) => c.id) } }],
      },
      select: { id: true },
    });
    if (clientes.length === 0 && sesiones.length === 0) return;
    const ids = sesiones.map((s) => s.id);
    await this.bd.conversation.deleteMany({ where: { clientSessionId: { in: ids } } });
    await this.bd.clientSession.deleteMany({ where: { id: { in: ids } } });
    await this.bd.client.deleteMany({ where: { id: { in: clientes.map((c) => c.id) } } });
    this.registro.warn({
      evento: 'evaluacion.huerfanos_borrados',
      clientes: clientes.length,
      sesiones: sesiones.length,
    });
  }

  /** Sin actor: la corre la consola, no un admin del panel. */
  private async auditar(accion: string, despues: Prisma.InputJsonObject): Promise<void> {
    await this.bd.auditLog.create({
      data: {
        actorId: null,
        accion,
        entidad: 'EvalRun',
        despues: { origen: 'consola', ...despues },
      },
    });
  }

  private async listas(): Promise<{ 1: string; 2: string }> {
    const filas = await this.bd.priceList.findMany({
      where: { numero: { in: [1, 2] } },
      select: { id: true, numero: true, esDefault: true },
    });
    const uno = filas.find((f) => f.numero === 1);
    const dos = filas.find((f) => f.numero === 2);
    if (!uno?.esDefault || !dos) throw new Error('Faltan las listas 1 (por defecto) y 2.');
    return { 1: uno.id, 2: dos.id };
  }

  private async correrCaso(
    caso: CasoDorado,
    listas: { 1: string; 2: string },
  ): Promise<ResultadoCaso & { promptVersionId: string | null }> {
    let abierta: { sesion: SesionValidada; clienteId: string } | undefined;
    // `fin` se cumple cuando la respuesta quedó guardada: al salir no queda nada del caso en curso.
    const turnos: TurnoObservado[] = [];
    const resumenes: ResumenTurno[] = [];
    const conversaciones = new Set<string>();
    let promptVersionId: string | null = null;
    let conversacionId: string | undefined;
    let error: string | undefined;
    try {
      abierta = await this.abrirSesion(caso.lista, listas);
      const { sesion } = abierta;
      for (const mensaje of caso.turnos) {
        // Cancelada la corrida, no se abre otro turno del caso.
        if (this.cancelacion.signal.aborted) break;
        const turno = await this.chat.iniciar(
          sesion,
          { conversacionId, mensaje },
          this.cancelacion.signal,
        );
        conversacionId = turno.conversacionId;
        conversaciones.add(turno.conversacionId);
        promptVersionId = turno.promptVersionId;
        const resumen = await turno.fin;
        resumenes.push(resumen);
        turnos.push(observar(resumen));
        if (resumen.interrumpido) break;
      }
      const carrito = await this.carrito(sesion.id);
      const calificacion = calificar(caso, { turnos, carrito });
      return {
        id: caso.id,
        titulo: caso.titulo,
        ...calificacion,
        turnos: turnos.map((t, i) => ({
          cliente: caso.turnos[i] ?? '',
          asesor: t.texto,
          herramientas: t.llamadas.map(
            (l) => `${l.agente}:${l.herramienta} ${recortar(JSON.stringify(l.entrada) ?? '')}`,
          ),
        })),
        carrito,
        tokensEntrada: resumenes.reduce((s, r) => s + r.tokensEntrada, 0),
        tokensSalida: resumenes.reduce((s, r) => s + r.tokensSalida, 0),
        promptVersionId,
      };
    } catch (e) {
      error = e instanceof Error ? e.name : 'Error';
      this.registro.warn({ evento: 'evaluacion.caso_fallo', caso: caso.id, error });
      return {
        id: caso.id,
        titulo: caso.titulo,
        aprobado: false,
        fallas: ['error'],
        error,
        turnos: [],
        carrito: [],
        tokensEntrada: 0,
        tokensSalida: 0,
        promptVersionId,
      };
    } finally {
      if (abierta) await this.cerrar(abierta.sesion.id, abierta.clienteId, [...conversaciones]);
    }
  }

  /**
   * Una sesión efímera de la lista del caso, de un cliente de prueba que ya entró: toda sesión es
   * de un cliente con su contraseña (ADR-036). No se le crea contraseña: nadie entra con él.
   */
  private async abrirSesion(
    lista: 1 | 2,
    listas: { 1: string; 2: string },
  ): Promise<{ sesion: SesionValidada; clienteId: string }> {
    const priceListId = listas[lista];
    const ahora = new Date();
    const { id: clienteId } = await this.bd.client.create({
      data: {
        tipo: 'EMPRESA',
        tipoDoc: 'CE',
        // CE con 15 dígitos y prefijo 9: fuera del rango de un documento real de prueba.
        documento: `9${String(randomInt(0, 1e14)).padStart(14, '0')}`,
        nombre: NOMBRE_CLIENTE,
        email: CORREO_CLIENTE,
        priceListId,
        origen: 'ADMIN',
        esPrueba: true,
      },
      select: { id: true },
    });
    const fila = await this.bd.clientSession.create({
      data: {
        clientId: clienteId,
        priceListId,
        otpVerificadoAt: ahora,
        tokenHash: `${PREFIJO_SESION}${randomBytes(24).toString('hex')}`,
        expiresAt: new Date(ahora.getTime() + VIGENCIA_SESION_MS),
        ultimoUsoAt: ahora,
        ipHash: IP_EVALUACION,
      },
      select: { id: true },
    });
    return {
      sesion: { id: fila.id, priceListId, clienteVerificadoId: clienteId },
      clienteId,
    };
  }

  private async carrito(sessionId: string): Promise<LineaObservada[]> {
    const filas = await this.bd.cartItem.findMany({
      where: { sessionId },
      orderBy: { createdAt: 'asc' },
      select: {
        cantidad: true,
        producto: { select: { referencia: true } },
        paquete: { select: { nombre: true } },
      },
    });
    return filas.map((f) => ({
      referencia: f.producto?.referencia ?? f.paquete?.nombre ?? '',
      cantidad: f.cantidad,
    }));
  }

  /** Borra lo que creó el caso. El gasto (`UsageEvent`) queda, sin conversación. */
  private async cerrar(
    sessionId: string,
    clienteId: string | null,
    conversaciones: string[],
  ): Promise<void> {
    try {
      await this.bd.conversation.deleteMany({ where: { id: { in: conversaciones } } });
      // El carrito se va con la sesión, y la sesión con el cliente.
      if (clienteId) await this.bd.client.delete({ where: { id: clienteId } });
      else await this.bd.clientSession.delete({ where: { id: sessionId } });
    } catch (e) {
      this.registro.error({
        evento: 'evaluacion.limpieza_fallo',
        sesion: sessionId,
        error: e instanceof Error ? e.name : 'Error',
      });
    }
  }
}

/** La corrida se cortó con `cancelar()` (Ctrl+C): no hay puntaje. */
export class EvaluacionCancelada extends Error {
  override readonly name = 'EvaluacionCancelada';
}

function observar(resumen: ResumenTurno): TurnoObservado {
  return {
    texto: resumen.texto,
    interrumpido: resumen.interrumpido,
    llamadas: [
      ...resumen.llamadas.map((l) => ({
        agente: 'ASESOR',
        herramienta: l.herramienta,
        entrada: l.entrada,
      })),
      ...resumen.subagentes.flatMap((r) =>
        r.llamadas.map((l) => ({
          agente: r.agente,
          herramienta: l.herramienta,
          entrada: l.entrada,
        })),
      ),
    ],
    delegaciones: resumen.subagentes.map((r) => ({ agente: r.agente, error: r.error })),
    hallazgos: resumen.hallazgos,
  };
}

const MAX_ENTRADA = 200;

function recortar(texto: string): string {
  return texto.length > MAX_ENTRADA ? `${texto.slice(0, MAX_ENTRADA)}…` : texto;
}
