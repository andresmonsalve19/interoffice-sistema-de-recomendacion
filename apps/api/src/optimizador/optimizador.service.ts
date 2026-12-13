import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  AGENTES_OPTIMIZABLES,
  type AgenteOptimizable,
  aplicarCambios,
  CONTACTO_COMERCIAL,
  CRITERIOS_EVALUADOR,
  type EvidenciaOptimizador,
  evidenciaParaOptimizar,
  leerRespuestaOptimizador,
  type RechazoDeCambios,
  UMBRAL_FALLA,
} from '@interoffice/ai';
import type { ClientePrisma, Prisma } from '@interoffice/db';
import { crearOcultador } from '../asesor/chat/ocultador.js';
import { TEXTO_SUPRIMIDO } from '../clientes/clientes.service.js';
import { PRISMA } from '../configuracion.js';
import {
  EvaluacionService,
  type OpcionesEvaluacion,
  type ResultadoCaso,
} from '../evaluacion/evaluacion.service.js';
import { compararCorridas, type Reporte } from '../evaluacion/reporte.js';
import { type CasoDorado, SET_DORADO } from '../evaluacion/set-dorado.js';
import { bloquearAgente } from '../ia/candado.js';
import { GatewayIaService } from '../ia/gateway.service.js';
import { CLAVE_EN_TEXTO, MAX_PROMPT, MAX_PROMPT_BYTES } from '../ia/ia.controller.js';
import { huellaPrompt } from '../ia/prompts.service.js';

/**
 * Topes del optimizador (tarea 7.3, ADR-027). Provisionales (context/12 B70): se ajustan con el
 * uso real.
 */
export const VENTANA_DIAS_DEFECTO = 30;
/** Calificaciones que se leen como evidencia, de la más reciente a la más vieja. */
export const CALIFICACIONES_MAXIMAS = 500;
export const MOTIVOS_POR_CRITERIO = 5;
export const COMENTARIOS_MAXIMOS = 20;
export const CASOS_FALLIDOS_MAXIMOS = 30;
/** Con estas propuestas sin revisar no se piden más: nadie las va a leer. */
export const PROPUESTAS_PENDIENTES_MAXIMAS = 10;
/** Tiempo máximo de la llamada al modelo, con reintentos y respaldo. */
export const TIEMPO_OPTIMIZADOR_MS = 180_000;

/**
 * Fallas del set dorado que una propuesta nunca puede aumentar: las reglas que se miden en código,
 * lo que corrigió el guardián, lo prohibido, las políticas que debía citar y el contacto de
 * comercial (docs/04 §6: los criterios críticos son exactitud y políticas).
 */
export function esFallaCritica(falla: string): boolean {
  return (
    falla === 'contacto' ||
    ['regla:', 'guardian:', 'prohibido:', 'politicas:'].some((p) => falla.startsWith(p))
  );
}

export const fallasCriticas = (reporte: Reporte) =>
  reporte.casos.reduce((suma, caso) => suma + caso.fallas.filter(esFallaCritica).length, 0);

const tokensDe = (reporte: Reporte) =>
  reporte.casos.reduce((suma, c) => suma + c.tokensEntrada + c.tokensSalida, 0);

export interface OpcionesOptimizador {
  /** Días de conversaciones calificadas y votos que se leen. Por defecto 30. */
  ventanaDias?: number;
  /** Casos del set dorado a la vez. */
  concurrencia?: number;
  /** Tope de tokens de cada corrida del set dorado (base y candidato). */
  topeTokens?: number;
  /** No correr la base: usar la última corrida completa guardada. */
  sinBase?: boolean;
  tiempoMaximoMs?: number;
  alTerminarCaso?: (corrida: 'base' | 'candidato', resultado: ResultadoCaso) => void;
}

export type MetricasCorrida = {
  puntaje: number;
  /** Corrieron todos los casos del set (sin el tope de tokens). */
  entera: boolean;
  criticas: number;
  tokens: number;
  evalRunId: string | null;
  fecha: string;
};

export type MetricasPropuesta = {
  base: MetricasCorrida;
  candidato: MetricasCorrida;
  deltaPuntaje: number;
  empeoraron: string[];
  mejoraron: string[];
  comparable: boolean;
  cumpleRegla: boolean;
};

export type ResultadoOptimizador =
  | {
      estado:
        | 'DETENIDA'
        | 'SIN_CONFIGURACION'
        | 'MUCHAS_PENDIENTES'
        | 'SIN_BASE'
        | 'SIN_EVIDENCIA'
        | 'RESPUESTA_INVALIDA'
        | 'PROMPT_CAMBIO';
    }
  | { estado: 'SIN_PROPUESTA'; diagnostico: string }
  | {
      estado: 'CAMBIOS_RECHAZADOS';
      rechazo: RechazoDeCambios | 'CLAVE' | 'SIN_PROMPT';
      cambio?: number;
      diagnostico: string;
    }
  | { estado: 'NO_MEJORA'; agente: AgenteOptimizable; metricas: MetricasPropuesta }
  | {
      estado: 'PROPUESTA';
      propuestaId: string;
      promptVersionId: string;
      agente: AgenteOptimizable;
      diff: string;
      metricas: MetricasPropuesta;
    };

/** Lo que se lee de la BD y se oculta antes de mandarlo al modelo. */
interface Evidencia extends EvidenciaOptimizador {
  activos: Map<AgenteOptimizable, { id: string; contenido: string }>;
}

/**
 * El optimizador (tarea 7.3, ADR-027): lee las calificaciones del evaluador, los votos y la última
 * corrida del set dorado, le pide al modelo un cambio de un prompt, lo aplica en código con sus
 * topes y corre el set dorado con el candidato. Solo si mejora el puntaje sin aumentar las fallas
 * críticas queda una `ImprovementProposal` PENDIENTE con su `PromptVersion` PROPUESTA; nada se
 * publica sin que un admin lo apruebe (7.4).
 */
@Injectable()
export class OptimizadorService {
  private readonly registro = new Logger(OptimizadorService.name);
  private readonly cancelacion = new AbortController();

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(GatewayIaService) private readonly ia: GatewayIaService,
    @Inject(EvaluacionService) private readonly evaluacion: EvaluacionService,
  ) {}

  /** Corta la llamada al modelo y la corrida del set dorado en curso (Ctrl+C). */
  cancelar(): void {
    this.cancelacion.abort();
    this.evaluacion.cancelar();
  }

  /** ¿Se cortó? Un error de la llamada al modelo cortada no es un fallo. */
  cancelado(): boolean {
    return this.cancelacion.signal.aborted;
  }

  async proponer(
    opciones: OpcionesOptimizador = {},
    set: readonly CasoDorado[] = SET_DORADO,
  ): Promise<ResultadoOptimizador> {
    if (await this.ia.detenida()) return { estado: 'DETENIDA' };
    const config = await this.ia.configuracion('OPTIMIZADOR');
    if (!config?.prompt) return { estado: 'SIN_CONFIGURACION' };
    const pendientes = await this.bd.improvementProposal.count({
      where: { estado: 'PENDIENTE' },
    });
    if (pendientes >= PROPUESTAS_PENDIENTES_MAXIMAS) return { estado: 'MUCHAS_PENDIENTES' };
    const guardada = await this.evaluacion.ultimoReporte();
    if (opciones.sinBase && !guardada) return { estado: 'SIN_BASE' };

    const evidencia = await this.evidencia(opciones.ventanaDias ?? VENTANA_DIAS_DEFECTO, guardada);
    if (!evidencia) return { estado: 'SIN_EVIDENCIA' };
    if (evidencia.activos.size === 0) return { estado: 'SIN_CONFIGURACION' };

    const respuesta = await this.ia.gateway.generarTexto('OPTIMIZADOR', {
      mensajes: [{ role: 'user', content: evidenciaParaOptimizar(evidencia) }],
      tiempoMaximoMs: opciones.tiempoMaximoMs ?? TIEMPO_OPTIMIZADOR_MS,
      senal: this.cancelacion.signal,
    });
    const leida = leerRespuestaOptimizador(respuesta.texto);
    if (!leida) {
      this.registro.warn({ evento: 'optimizador.respuesta_invalida' });
      return { estado: 'RESPUESTA_INVALIDA' };
    }
    // El modelo pudo copiar un dato personal de la evidencia: se oculta antes de guardarlo.
    const ocultar = await crearOcultador(this.bd, [
      leida.diagnostico,
      ...leida.grupos.map((g) => g.patron),
      leida.propuesta?.justificacion ?? '',
    ]);
    const diagnostico = ocultar(leida.diagnostico);
    const { propuesta } = leida;
    if (!propuesta) return { estado: 'SIN_PROPUESTA', diagnostico };

    const activo = evidencia.activos.get(propuesta.agente);
    if (!activo) return { estado: 'CAMBIOS_RECHAZADOS', rechazo: 'SIN_PROMPT', diagnostico };
    const candidato = aplicarCambios(
      activo.contenido,
      propuesta.cambios,
      CONTACTO_COMERCIAL,
      MAX_PROMPT,
    );
    if (!candidato.ok) {
      return {
        estado: 'CAMBIOS_RECHAZADOS',
        rechazo: candidato.rechazo,
        ...(candidato.cambio === undefined ? {} : { cambio: candidato.cambio }),
        diagnostico,
      };
    }
    if (Buffer.byteLength(candidato.contenido, 'utf8') > MAX_PROMPT_BYTES) {
      return { estado: 'CAMBIOS_RECHAZADOS', rechazo: 'MUY_LARGO', diagnostico };
    }
    if (CLAVE_EN_TEXTO.test(candidato.contenido)) {
      return { estado: 'CAMBIOS_RECHAZADOS', rechazo: 'CLAVE', diagnostico };
    }

    const evaluar = (corrida: 'base' | 'candidato'): OpcionesEvaluacion => ({
      ...(opciones.concurrencia === undefined ? {} : { concurrencia: opciones.concurrencia }),
      ...(opciones.topeTokens === undefined ? {} : { topeTokens: opciones.topeTokens }),
      ...(opciones.alTerminarCaso
        ? { alTerminarCaso: (r: ResultadoCaso) => opciones.alTerminarCaso?.(corrida, r) }
        : {}),
    });
    let base: { reporte: Reporte; evalRunId: string | null };
    if (opciones.sinBase && guardada) {
      base = { reporte: guardada, evalRunId: null };
    } else {
      const corrida = await this.evaluacion.evaluar(evaluar('base'), set);
      base = { reporte: corrida.reporte, evalRunId: corrida.evalRunId };
    }

    const version = await this.crearCandidato(propuesta.agente, activo.id, candidato.contenido);
    if (!version) return { estado: 'PROMPT_CAMBIO' };
    let corrida;
    try {
      corrida = await this.evaluacion.evaluar(
        {
          ...evaluar('candidato'),
          candidato: {
            agente: propuesta.agente,
            promptVersionId: version.id,
            contenido: candidato.contenido,
          },
        },
        set,
      );
    } catch (error) {
      // Una corrida que falló o se cortó no dice nada del candidato: no queda.
      await this.descartar(version.id, propuesta.agente, null);
      throw error;
    }

    const metricas = this.metricas(
      base,
      { reporte: corrida.reporte, evalRunId: corrida.evalRunId },
      set.length,
    );
    if (!metricas.cumpleRegla) {
      await this.descartar(version.id, propuesta.agente, metricas);
      return { estado: 'NO_MEJORA', agente: propuesta.agente, metricas };
    }

    const evidenciaGuardada = {
      diagnostico,
      grupos: leida.grupos.map((g) => ({ ...g, patron: ocultar(g.patron) })),
      metricas,
      fuentes: {
        ventanaDias: opciones.ventanaDias ?? VENTANA_DIAS_DEFECTO,
        calificadas: evidencia.calificadas,
        negativos: evidencia.votos.negativos,
        positivos: evidencia.votos.positivos,
      },
    } satisfies Prisma.InputJsonObject;
    const creada = await this.bd.$transaction(async (tx) => {
      await tx.promptVersion.update({
        where: { id: version.id },
        data: { evalRunId: corrida.evalRunId },
      });
      const fila = await tx.improvementProposal.create({
        data: {
          tipo: propuesta.tipo,
          agente: propuesta.agente,
          diff: candidato.diff,
          justificacion: ocultar(propuesta.justificacion),
          evidencia: evidenciaGuardada,
          promptVersionId: version.id,
        },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          actorId: null,
          accion: 'propuesta.creada',
          entidad: 'ImprovementProposal',
          entidadId: fila.id,
          despues: {
            origen: 'consola',
            tipo: propuesta.tipo,
            agente: propuesta.agente,
            promptVersionId: version.id,
            deltaPuntaje: metricas.deltaPuntaje,
          },
        },
      });
      return fila;
    });
    return {
      estado: 'PROPUESTA',
      propuestaId: creada.id,
      promptVersionId: version.id,
      agente: propuesta.agente,
      diff: candidato.diff,
      metricas,
    };
  }

  /**
   * La evidencia de la ventana, con los datos personales ocultos. `null` si no hay nada que
   * mejorar: ni fallas de la rúbrica, ni votos negativos, ni casos fallidos en el set dorado.
   */
  private async evidencia(ventanaDias: number, reporte: Reporte | null): Promise<Evidencia | null> {
    const desde = new Date(Date.now() - ventanaDias * 24 * 60 * 60 * 1000);
    const [calificaciones, votos, comentarios] = await Promise.all([
      this.bd.conversationEval.findMany({
        where: { estado: 'CALIFICADA', calificadaAt: { gte: desde } },
        orderBy: [{ calificadaAt: 'desc' }, { id: 'desc' }],
        take: CALIFICACIONES_MAXIMAS,
        select: {
          entendimiento: true,
          pertinencia: true,
          completitud: true,
          exactitud: true,
          politicas: true,
          claridad: true,
          eficiencia: true,
          motivos: true,
        },
      }),
      this.bd.feedback.groupBy({
        by: ['valor'],
        where: { createdAt: { gte: desde } },
        _count: { _all: true },
      }),
      this.bd.feedback.findMany({
        where: {
          createdAt: { gte: desde },
          valor: 'DOWN',
          comentario: { not: null },
          NOT: { comentario: TEXTO_SUPRIMIDO },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: COMENTARIOS_MAXIMOS,
        select: { comentario: true },
      }),
    ]);

    const fallas = CRITERIOS_EVALUADOR.map((criterio) => {
      const fallidas = calificaciones.filter((c) => {
        const valor = c[criterio];
        return valor !== null && valor <= UMBRAL_FALLA;
      });
      const motivos = fallidas
        .map((c) => {
          const motivo = (c.motivos as Record<string, unknown> | null)?.[criterio];
          return typeof motivo === 'string' ? motivo.trim() : '';
        })
        .filter(Boolean)
        .slice(0, MOTIVOS_POR_CRITERIO);
      return { criterio, veces: fallidas.length, motivos };
    })
      .filter((f) => f.veces > 0)
      .sort((a, b) => b.veces - a.veces);
    const contar = (valor: 'UP' | 'DOWN') => votos.find((v) => v.valor === valor)?._count._all ?? 0;
    const textosComentarios = comentarios.map((c) => c.comentario?.trim() ?? '').filter(Boolean);
    const fallidos = (reporte?.casos ?? [])
      .filter((c) => !c.aprobado)
      .slice(0, CASOS_FALLIDOS_MAXIMOS)
      .map((c) => ({ id: c.id, titulo: c.titulo, fallas: c.fallas }));
    if (fallas.length === 0 && contar('DOWN') === 0 && fallidos.length === 0) return null;

    const ocultar = await crearOcultador(this.bd, [
      ...fallas.flatMap((f) => f.motivos),
      ...textosComentarios,
    ]);
    const activos = new Map<AgenteOptimizable, { id: string; contenido: string }>();
    for (const agente of AGENTES_OPTIMIZABLES) {
      const prompt = (await this.ia.configuracion(agente))?.prompt;
      if (prompt) activos.set(agente, { id: prompt.id, contenido: prompt.contenido });
    }
    return {
      calificadas: calificaciones.length,
      fallasPorCriterio: fallas.map((f) => ({ ...f, motivos: f.motivos.map(ocultar) })),
      votos: {
        positivos: contar('UP'),
        negativos: contar('DOWN'),
        comentarios: textosComentarios.map(ocultar),
      },
      setDorado: reporte
        ? { puntaje: reporte.puntaje, casos: reporte.casos.length, fallidos }
        : null,
      prompts: [...activos].map(([agente, p]) => ({ agente, contenido: p.contenido })),
      activos,
    };
  }

  /**
   * La versión PROPUESTA del candidato, con el número siguiente del agente. `null` si el prompt
   * activo cambió mientras se pensaba la propuesta: el cambio se hizo sobre otro texto.
   */
  private async crearCandidato(
    agente: AgenteOptimizable,
    activoId: string,
    contenido: string,
  ): Promise<{ id: string } | null> {
    return this.bd.$transaction(async (tx) => {
      await bloquearAgente(tx, agente);
      const config = await tx.agentConfig.findUnique({
        where: { agente },
        select: { promptVersion: { select: { id: true, estado: true } } },
      });
      if (config?.promptVersion?.id !== activoId || config.promptVersion.estado !== 'ACTIVA') {
        return null;
      }
      const ultima = await tx.promptVersion.findFirst({
        where: { agente },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const fila = await tx.promptVersion.create({
        data: {
          agente,
          version: (ultima?.version ?? 0) + 1,
          contenido,
          estado: 'PROPUESTA',
          autor: 'OPTIMIZADOR',
        },
        select: { id: true, version: true },
      });
      await tx.auditLog.create({
        data: {
          actorId: null,
          accion: 'prompt.propuesto',
          entidad: 'PromptVersion',
          entidadId: fila.id,
          despues: {
            agente,
            version: fila.version,
            estado: 'PROPUESTA',
            autor: 'OPTIMIZADOR',
            huella: huellaPrompt(contenido),
          },
        },
      });
      return { id: fila.id };
    });
  }

  /** Borra un candidato que no quedó; la auditoría dice por qué (con sus métricas, si hubo). */
  private async descartar(
    id: string,
    agente: AgenteOptimizable,
    metricas: MetricasPropuesta | null,
  ): Promise<void> {
    await this.bd.$transaction(async (tx) => {
      await tx.promptVersion.deleteMany({ where: { id, estado: 'PROPUESTA' } });
      await tx.auditLog.create({
        data: {
          actorId: null,
          accion: 'prompt.descartado',
          entidad: 'PromptVersion',
          entidadId: id,
          despues: {
            agente,
            motivo: metricas ? 'NO_MEJORA' : 'EVALUACION_FALLIDA',
            ...(metricas
              ? {
                  deltaPuntaje: metricas.deltaPuntaje,
                  criticasBase: metricas.base.criticas,
                  criticasCandidato: metricas.candidato.criticas,
                }
              : {}),
          },
        },
      });
    });
  }

  private metricas(
    base: { reporte: Reporte; evalRunId: string | null },
    candidato: { reporte: Reporte; evalRunId: string | null },
    casosDelSet: number,
  ): MetricasPropuesta {
    const comparacion = compararCorridas(candidato.reporte, base.reporte);
    const medir = (c: { reporte: Reporte; evalRunId: string | null }): MetricasCorrida => ({
      puntaje: c.reporte.puntaje,
      entera: c.reporte.casos.length === casosDelSet,
      criticas: fallasCriticas(c.reporte),
      tokens: tokensDe(c.reporte),
      evalRunId: c.evalRunId,
      fecha: c.reporte.fecha,
    });
    const metricasBase = medir(base);
    const metricasCandidato = medir(candidato);
    return {
      base: metricasBase,
      candidato: metricasCandidato,
      deltaPuntaje: comparacion.deltaPuntaje,
      empeoraron: comparacion.empeoraron.map((c) => c.id),
      mejoraron: comparacion.mejoraron.map((c) => c.id),
      comparable: comparacion.comparable,
      cumpleRegla:
        comparacion.comparable &&
        !comparacion.casosDistintos &&
        metricasBase.entera &&
        metricasCandidato.entera &&
        comparacion.deltaPuntaje > 0 &&
        metricasCandidato.criticas <= metricasBase.criticas,
    };
  }
}
