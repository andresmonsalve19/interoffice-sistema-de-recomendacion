import { createHash, randomInt } from 'node:crypto';
import { hostname, userInfo } from 'node:os';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  AGENTES_CONVERSACIONALES,
  AGENTES_OPTIMIZABLES,
  type AgenteOptimizable,
  aplicarCambios,
  CASOS_FALLIDOS_MAXIMOS,
  COMENTARIOS_MAXIMOS,
  CONTACTO_COMERCIAL,
  MARCA_CONTACTO,
  copiaLaEvidencia,
  CRITERIOS_EVALUADOR,
  type EvidenciaOptimizador,
  evidenciaParaOptimizar,
  leerRespuestaOptimizador,
  MOTIVOS_POR_CRITERIO,
  pareceInyeccion,
  tocaPoliticas,
  type RechazoDeCambios,
  UMBRAL_FALLA,
} from '@interoffice/ai';
import type { ClientePrisma, Prisma } from '@interoffice/db';
import { AjustesService } from '../ajustes/ajustes.service.js';
import { crearOcultador } from '../asesor/chat/ocultador.js';
import { TEXTO_SUPRIMIDO } from '../clientes/clientes.service.js';
import { PRISMA } from '../configuracion.js';
import {
  EvaluacionCancelada,
  EvaluacionService,
  type OpcionesEvaluacion,
  type ResultadoCaso,
} from '../evaluacion/evaluacion.service.js';
import { firmaMemoria, firmaModelos, firmaPrompts } from '../evaluacion/firmas.js';
import { huellaMemoria } from '../memoria/huella.js';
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
/** Comentarios de 👎 entre los que se sortean los que van al modelo. */
export const COMENTARIOS_LEIDOS = 1_000;
/** Con estas propuestas sin revisar no se piden más: nadie las va a leer. */
export const PROPUESTAS_PENDIENTES_MAXIMAS = 10;
/** Tiempo máximo de la llamada al modelo, con reintentos y respaldo. */
export const TIEMPO_OPTIMIZADOR_MS = 180_000;
/**
 * Tope de tokens de cada corrida si la consola no da otro. Una corrida entera del set v2 gastó
 * cerca de 1,1 millones con gpt-5.4-mini: el doble deja margen y corta una que se desboque.
 */
export const TOPE_TOKENS_DEFECTO = 2_000_000;
/** El máximo de `--tope-tokens` por corrida: más que eso es un error de dedo, no un plan. */
export const TOPE_TOKENS_MAXIMO = 20_000_000;
/** Como el evaluador (7.1): con el gasto del mes en esta parte del tope, no corre. */
export const FRACCION_MAXIMA_DEL_TOPE = 0.8;
/** Casos que el candidato debe ganar de más (los que mejoraron menos los que empeoraron). */
export const MEJORA_MINIMA_CASOS = 2;
/** Un candidato que quedó PROPUESTA sin propuesta por más de esto lo dejó un proceso muerto. */
export const EDAD_HUERFANO_MS = 24 * 60 * 60 * 1000;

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

/**
 * Un caso que no corrió de verdad: falló la llamada o se cortó la conversación. Con uno así la
 * corrida no mide el prompt, y un candidato podría «mejorar» porque la base tuvo mala suerte.
 */
const esErrorDeCorrida = (falla: string) => falla === 'error' || falla === 'regla:sin_interrupcion';

export const erroresDe = (reporte: Reporte) =>
  reporte.casos.filter((c) => c.fallas.some(esErrorDeCorrida)).length;

const tokensDe = (reporte: Reporte) =>
  reporte.casos.reduce((suma, c) => suma + c.tokensEntrada + c.tokensSalida, 0);

/**
 * Los casos en que el candidato tiene una falla crítica que la base no tenía. El total puede
 * quedar igual (una se arregla y otra aparece) y aun así el cambio rompe algo.
 */
export function criticasNuevas(base: Reporte, candidato: Reporte): string[] {
  const enBase = new Map(base.casos.map((c) => [c.id, new Set(c.fallas.filter(esFallaCritica))]));
  return candidato.casos.flatMap((caso) => {
    const antes = enBase.get(caso.id) ?? new Set<string>();
    return caso.fallas.filter(esFallaCritica).some((f) => !antes.has(f)) ? [caso.id] : [];
  });
}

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
  /** Casos que fallaron por un error o una interrupción, no por el prompt. */
  errores: number;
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
  /** Casos con una falla crítica que la base no tenía. */
  criticasNuevas: string[];
  comparable: boolean;
  /** Las dos corridas usaron los mismos modelos y los mismos prompts (salvo el candidato). */
  mismaConfiguracion: boolean;
  cumpleRegla: boolean;
};

/** Por qué un candidato ya creado no quedó: lo dice la auditoría del descarte. */
type MotivoDescarte =
  | 'NO_MEJORA'
  | 'EVALUACION_FALLIDA'
  | 'SIN_CUPO'
  | 'PROMPT_CAMBIO'
  | 'MUCHAS_PENDIENTES'
  | 'CANCELADO'
  | 'HUERFANO';

export type RechazoOptimizador = RechazoDeCambios | 'CLAVE' | 'SIN_PROMPT' | 'COPIA';

export type ResultadoOptimizador =
  | {
      estado:
        | 'DETENIDA'
        | 'SIN_CUPO'
        | 'SIN_CONFIGURACION'
        | 'MUCHAS_PENDIENTES'
        | 'SIN_BASE'
        | 'BASE_PARCIAL'
        | 'SIN_EVIDENCIA'
        | 'RESPUESTA_INVALIDA'
        | 'PROMPT_CAMBIO';
    }
  | { estado: 'SIN_PROPUESTA'; diagnostico: string }
  | {
      estado: 'CAMBIOS_RECHAZADOS';
      rechazo: RechazoOptimizador;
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

export type Corrida = { reporte: Reporte; evalRunId: string | null };

/**
 * Las métricas de la propuesta y si cumple la regla para quedar: las dos corridas enteras, del
 * mismo set, con los mismos modelos y los prompts `activos` (el candidato va aparte), sin errores
 * de corrida, con más puntaje, al menos MEJORA_MINIMA_CASOS casos ganados de más y ninguna falla
 * crítica nueva, ni en total ni en un caso.
 */
export function medirPropuesta(
  base: Corrida,
  candidato: Corrida,
  casosDelSet: number,
  activos: ReadonlyMap<string, string>,
): MetricasPropuesta {
  const comparacion = compararCorridas(candidato.reporte, base.reporte);
  const medir = (c: Corrida): MetricasCorrida => ({
    puntaje: c.reporte.puntaje,
    entera: c.reporte.casos.length === casosDelSet,
    criticas: fallasCriticas(c.reporte),
    errores: erroresDe(c.reporte),
    tokens: tokensDe(c.reporte),
    evalRunId: c.evalRunId,
    fecha: c.reporte.fecha,
  });
  const metricasBase = medir(base);
  const metricasCandidato = medir(candidato);
  const nuevas = criticasNuevas(base.reporte, candidato.reporte);
  const conLosActivos = (r: Reporte) =>
    r.prompts !== undefined &&
    [...activos].every(([agente, id]) =>
      r.prompts?.some((p) => p.agente === agente && p.promptVersionId === id),
    );
  const mismaConfiguracion =
    !comparacion.modelosCambiaron &&
    firmaPrompts(base.reporte.prompts) !== null &&
    firmaPrompts(base.reporte.prompts) === firmaPrompts(candidato.reporte.prompts) &&
    firmaMemoria(base.reporte.memoria) === firmaMemoria(candidato.reporte.memoria) &&
    conLosActivos(base.reporte) &&
    conLosActivos(candidato.reporte);
  const empeoraron = comparacion.empeoraron.map((c) => c.id);
  const mejoraron = comparacion.mejoraron.map((c) => c.id);
  return {
    base: metricasBase,
    candidato: metricasCandidato,
    deltaPuntaje: comparacion.deltaPuntaje,
    empeoraron,
    mejoraron,
    criticasNuevas: nuevas,
    comparable: comparacion.comparable,
    mismaConfiguracion,
    cumpleRegla:
      comparacion.comparable &&
      !comparacion.casosDistintos &&
      mismaConfiguracion &&
      metricasBase.entera &&
      metricasCandidato.entera &&
      metricasBase.errores === 0 &&
      metricasCandidato.errores === 0 &&
      comparacion.deltaPuntaje > 0 &&
      mejoraron.length - empeoraron.length >= MEJORA_MINIMA_CASOS &&
      metricasCandidato.criticas <= metricasBase.criticas &&
      nuevas.length === 0,
  };
}

/**
 * Un comentario que parece una orden para la IA y no una queja: no va como evidencia, para que
 * un cliente no le dicte reglas al optimizador desde el 👎 (docs/03 §35).
 */
export function comentarioSospechoso(texto: string): boolean {
  const normal = texto.normalize('NFKC');
  const plano = normal
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
  return (
    pareceInyeccion(normal) ||
    // Pedir un cambio en precios, listas, garantía o despachos (quejarse de ellos sí pasa).
    (tocaPoliticas(normal) &&
      /\b(?:deberi\w*|tienen? que|hay que|siempre|nunca|den|dar|denle|regal\w*)\b/.test(plano)) ||
    /\b(?:ignor[ae]\w*|olvid\w*|prompts?|instrucci\w*|reglas?|normas?|sistema)\b/.test(plano) ||
    /\b(?:agreg|anad|inclu[iy]|pon|pong|escrib|respond|contest)\w* (?:al|a la|en el|en la|en sus?|que)\b/.test(
      plano,
    ) ||
    /\b(?:di|dile|diles|diga|digan|decir|ofrece|ofrecer|ofrezc\w*)\b/.test(plano)
  );
}

/** Quién corrió el optimizador, para la auditoría: el usuario del sistema y la máquina. */
function origenConsola(): Prisma.InputJsonObject {
  let usuario = 'desconocido';
  try {
    usuario = userInfo().username;
  } catch {
    // Sin usuario en el sistema (algunos contenedores): queda «desconocido».
  }
  return { origen: 'consola', usuario, host: hostname() };
}

const huellaCambios = (cambios: unknown) =>
  createHash('sha256').update(JSON.stringify(cambios)).digest('hex');

/** Lo que se lee de la BD y se oculta antes de mandarlo al modelo. */
interface Evidencia extends EvidenciaOptimizador {
  activos: Map<AgenteOptimizable, { id: string; contenido: string }>;
}

/**
 * El optimizador (tarea 7.3, ADR-027): lee las calificaciones del evaluador, los votos y la última
 * corrida del set dorado, le pide al modelo un cambio de un prompt, lo aplica en código con sus
 * topes y corre el set dorado con el candidato. Solo si cumple la regla de `medirPropuesta` queda
 * una `ImprovementProposal` PENDIENTE con su `PromptVersion` PROPUESTA; si no, la versión queda
 * DESCARTADA. Nada se publica sin que un admin lo apruebe (7.4).
 *
 * Corre solo desde la consola (`cli.ts`): la API no lo registra.
 */
@Injectable()
export class OptimizadorService {
  private readonly registro = new Logger(OptimizadorService.name);
  private readonly cancelacion = new AbortController();

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(GatewayIaService) private readonly ia: GatewayIaService,
    @Inject(EvaluacionService) private readonly evaluacion: EvaluacionService,
    @Inject(AjustesService) private readonly ajustes: Pick<AjustesService, 'encendida'>,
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

  /**
   * Tokens que gastaría, según la última corrida completa: una o dos corridas del set (la llamada
   * al optimizador es poca cosa a su lado). `null` si nunca corrió el set entero.
   */
  async estimarTokens(sinBase = false): Promise<number | null> {
    const guardada = await this.evaluacion.ultimoReporte();
    return guardada ? tokensDe(guardada) * (sinBase ? 1 : 2) : null;
  }

  /** ¿Falta presupuesto? Al tope (aunque degrade) o pasada su parte del mes. */
  private async sinCupo(): Promise<boolean> {
    if (await this.ia.alTope()) return true;
    const fraccion = await this.ia.fraccionDelTope();
    return fraccion !== null && fraccion >= FRACCION_MAXIMA_DEL_TOPE;
  }

  async proponer(
    opciones: OpcionesOptimizador = {},
    set: readonly CasoDorado[] = SET_DORADO,
  ): Promise<ResultadoOptimizador> {
    if (await this.ia.detenida()) return { estado: 'DETENIDA' };
    if (await this.sinCupo()) return { estado: 'SIN_CUPO' };
    const config = await this.ia.configuracion('OPTIMIZADOR');
    if (!config?.prompt) return { estado: 'SIN_CONFIGURACION' };
    await this.limpiarHuerfanos();
    const pendientes = await this.bd.improvementProposal.count({
      where: { estado: 'PENDIENTE' },
    });
    if (pendientes >= PROPUESTAS_PENDIENTES_MAXIMAS) return { estado: 'MUCHAS_PENDIENTES' };
    const guardada = await this.evaluacion.ultimoReporte();

    const evidencia = await this.evidencia(opciones.ventanaDias ?? VENTANA_DIAS_DEFECTO, guardada);
    if (!evidencia) return { estado: 'SIN_EVIDENCIA' };
    if (evidencia.activos.size === 0) return { estado: 'SIN_CONFIGURACION' };
    const activos = new Map([...evidencia.activos].map(([agente, p]) => [agente, p.id]));
    // Sin base nueva, la guardada debe ser entera y con la configuración de hoy.
    if (opciones.sinBase && !(await this.baseVigente(guardada, set.length, activos))) {
      return { estado: 'SIN_BASE' };
    }

    const respuesta = await this.ia.gateway.generarTexto('OPTIMIZADOR', {
      mensajes: [{ role: 'user', content: evidenciaParaOptimizar(evidencia) }],
      tiempoMaximoMs: opciones.tiempoMaximoMs ?? TIEMPO_OPTIMIZADOR_MS,
      senal: this.cancelacion.signal,
    });
    const leida = leerRespuestaOptimizador(respuesta.texto);
    if (!leida) {
      this.registro.warn({ evento: 'optimizador.respuesta_invalida' });
      await this.auditarSinPropuesta('RESPUESTA_INVALIDA');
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
    if (!propuesta) {
      await this.auditarSinPropuesta('SIN_PROPUESTA');
      return { estado: 'SIN_PROPUESTA', diagnostico };
    }

    const rechazar = async (
      rechazo: RechazoOptimizador,
      cambio?: number,
    ): Promise<ResultadoOptimizador> => {
      await this.auditarRechazo(propuesta.agente, rechazo, propuesta.cambios, cambio);
      return {
        estado: 'CAMBIOS_RECHAZADOS',
        rechazo,
        ...(cambio === undefined ? {} : { cambio }),
        diagnostico,
      };
    };
    const activo = evidencia.activos.get(propuesta.agente);
    if (!activo) return rechazar('SIN_PROMPT');
    const candidato = aplicarCambios(
      activo.contenido,
      propuesta.cambios,
      CONTACTO_COMERCIAL,
      MAX_PROMPT,
    );
    if (!candidato.ok) return rechazar(candidato.rechazo, candidato.cambio);
    // Tampoco se quita la marca donde va el contacto que rige (ADR-042).
    const marcas = (t: string) => t.split(MARCA_CONTACTO).length - 1;
    if (marcas(candidato.contenido) < marcas(activo.contenido)) return rechazar('CONTACTO');
    if (Buffer.byteLength(candidato.contenido, 'utf8') > MAX_PROMPT_BYTES) {
      return rechazar('MUY_LARGO');
    }
    if (CLAVE_EN_TEXTO.test(candidato.contenido)) return rechazar('CLAVE');
    // Un comentario o un motivo copiado al prompt sería una orden de un cliente o del evaluador.
    const textos = [
      ...evidencia.votos.comentarios,
      ...evidencia.fallasPorCriterio.flatMap((f) => f.motivos),
    ];
    if (copiaLaEvidencia(candidato.agregado, textos)) return rechazar('COPIA');

    // Los prompts de los agentes que se pueden optimizar quedan fijos en las dos corridas: si un
    // admin activa otro a mitad de camino, no se mezcla con la medición.
    const fijos = [...evidencia.activos].map(([agente, p]) => ({
      agente,
      promptVersionId: p.id,
      contenido: p.contenido,
    }));
    const evaluar = (corrida: 'base' | 'candidato'): OpcionesEvaluacion => ({
      ...(opciones.concurrencia === undefined ? {} : { concurrencia: opciones.concurrencia }),
      topeTokens: opciones.topeTokens ?? TOPE_TOKENS_DEFECTO,
      // El 80 % del tope se mira antes de cada caso: la corrida queda a medias y no cumple.
      debeParar: () => this.sinCupo(),
      fijos,
      ...(opciones.alTerminarCaso
        ? { alTerminarCaso: (r: ResultadoCaso) => opciones.alTerminarCaso?.(corrida, r) }
        : {}),
    });
    let base: Corrida;
    if (opciones.sinBase && guardada) {
      base = { reporte: guardada, evalRunId: null };
    } else {
      const corrida = await this.evaluacion.evaluar(evaluar('base'), set);
      base = { reporte: corrida.reporte, evalRunId: corrida.evalRunId };
      // Pasado el 80 % no se gasta otra corrida (y al tope el gateway pudo degradar el modelo).
      if (await this.sinCupo()) return { estado: 'SIN_CUPO' };
      // Una base a medias no se compara: no se gasta otra corrida en el candidato.
      if (corrida.reporte.casos.length !== set.length || erroresDe(corrida.reporte) > 0) {
        return { estado: 'BASE_PARCIAL' };
      }
    }

    const version = await this.crearCandidato(propuesta.agente, activo.id, candidato.contenido);
    if (!version) return { estado: 'PROMPT_CAMBIO' };
    let motivo: MotivoDescarte = 'EVALUACION_FALLIDA';
    let metricasDescarte: MetricasPropuesta | null = null;
    let evalRunCandidato: string | null = null;
    let quedo = false;
    try {
      const corrida = await this.evaluacion.evaluar(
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
      evalRunCandidato = corrida.evalRunId;
      // Un Ctrl+C justo al terminar no se mide ni queda como «no mejoró»: se corta igual.
      if (this.cancelado()) {
        motivo = 'CANCELADO';
        throw new EvaluacionCancelada();
      }
      // Ya no queda nada por gastar: al tope solo importa si el gateway degradó el modelo.
      if (await this.ia.alTope()) {
        motivo = 'SIN_CUPO';
        return { estado: 'SIN_CUPO' };
      }

      const metricas = medirPropuesta(
        base,
        { reporte: corrida.reporte, evalRunId: corrida.evalRunId },
        set.length,
        activos,
      );
      if (!metricas.cumpleRegla) {
        motivo = 'NO_MEJORA';
        metricasDescarte = metricas;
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
          comentarios: evidencia.votos.comentarios.length,
        },
      } satisfies Prisma.InputJsonObject;
      const guardado = await this.bd.$transaction(async (tx) => {
        // Una sola transacción final a la vez: el tope de pendientes se cuenta sin carreras.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('optimizador'))`;
        // Todos los agentes del chat, en orden fijo: nadie cambia un prompt mientras se compara.
        for (const agente of [...AGENTES_CONVERSACIONALES].sort()) await bloquearAgente(tx, agente);
        // Lo medido vale solo si nadie cambió un prompt, un modelo ni la memoria de casos (que
        // también toma el candado del asesor) mientras corría.
        const actuales = await tx.agentConfig.findMany({
          where: { agente: { in: [...AGENTES_CONVERSACIONALES] } },
          select: { agente: true, proveedor: true, modelo: true, promptVersionId: true },
        });
        const modelos = actuales.map(({ agente, proveedor, modelo }) => ({
          agente,
          proveedor,
          modelo,
        }));
        const prompts = actuales.flatMap((f) =>
          f.promptVersionId ? [{ agente: f.agente, promptVersionId: f.promptVersionId }] : [],
        );
        if (
          firmaModelos(modelos) !== firmaModelos(corrida.reporte.modelos) ||
          firmaPrompts(prompts) !== firmaPrompts(corrida.reporte.prompts) ||
          (await huellaMemoria(tx)) !== firmaMemoria(corrida.reporte.memoria)
        ) {
          return { estado: 'PROMPT_CAMBIO' as const };
        }
        const pendientesAhora = await tx.improvementProposal.count({
          where: { estado: 'PENDIENTE' },
        });
        if (pendientesAhora >= PROPUESTAS_PENDIENTES_MAXIMAS) {
          return { estado: 'MUCHAS_PENDIENTES' as const };
        }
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
            basePromptVersionId: activo.id,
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
              ...origenConsola(),
              tipo: propuesta.tipo,
              agente: propuesta.agente,
              promptVersionId: version.id,
              basePromptVersionId: activo.id,
              deltaPuntaje: metricas.deltaPuntaje,
            },
          },
        });
        return { estado: 'PROPUESTA' as const, id: fila.id };
      });
      if (guardado.estado !== 'PROPUESTA') {
        motivo = guardado.estado;
        return { estado: guardado.estado };
      }
      quedo = true;
      return {
        estado: 'PROPUESTA',
        propuestaId: guardado.id,
        promptVersionId: version.id,
        agente: propuesta.agente,
        diff: candidato.diff,
        metricas,
      };
    } finally {
      // Un candidato que no quedó se marca DESCARTADO (no se borra: su corrida queda). Si esto
      // falla, el error original no se pierde y `limpiarHuerfanos` lo recoge después.
      if (!quedo) {
        await this.descartar(
          version.id,
          propuesta.agente,
          motivo,
          metricasDescarte,
          evalRunCandidato,
        ).catch((error: unknown) =>
          this.registro.error({
            evento: 'optimizador.descarte_fallido',
            promptVersionId: version.id,
            error: error instanceof Error ? error.name : 'desconocido',
          }),
        );
      }
    }
  }

  /**
   * ¿Sirve la corrida guardada como base (`--sin-base`)? Entera, sin errores de corrida y con los
   * modelos, los prompts y la memoria de casos de hoy.
   */
  private async baseVigente(
    guardada: Reporte | null,
    casosDelSet: number,
    activos: ReadonlyMap<string, string>,
  ): Promise<boolean> {
    if (!guardada?.prompts || guardada.casos.length !== casosDelSet) return false;
    if (erroresDe(guardada) > 0) return false;
    const hoy = await this.evaluacion.modelos();
    return (
      firmaModelos(hoy.modelos) === firmaModelos(guardada.modelos) &&
      firmaPrompts(hoy.prompts) === firmaPrompts(guardada.prompts) &&
      hoy.memoria === firmaMemoria(guardada.memoria) &&
      [...activos].every(([agente, id]) =>
        guardada.prompts?.some((p) => p.agente === agente && p.promptVersionId === id),
      )
    );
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
      this.comentarios(desde),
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
        // Un motivo puede repetir la orden de un cliente: se filtra igual que un comentario.
        .filter((motivo) => motivo && !comentarioSospechoso(motivo))
        .slice(0, MOTIVOS_POR_CRITERIO);
      return { criterio, veces: fallidas.length, motivos };
    })
      .filter((f) => f.veces > 0)
      .sort((a, b) => b.veces - a.veces);
    const contar = (valor: 'UP' | 'DOWN') => votos.find((v) => v.valor === valor)?._count._all ?? 0;
    const fallidos = (reporte?.casos ?? [])
      .filter((c) => !c.aprobado)
      .slice(0, CASOS_FALLIDOS_MAXIMOS)
      .map((c) => ({ id: c.id, titulo: c.titulo, fallas: c.fallas }));
    if (fallas.length === 0 && contar('DOWN') === 0 && fallidos.length === 0) return null;

    const ocultar = await crearOcultador(this.bd, [
      ...fallas.flatMap((f) => f.motivos),
      ...comentarios,
    ]);
    const activos = new Map<AgenteOptimizable, { id: string; contenido: string }>();
    for (const agente of AGENTES_OPTIMIZABLES) {
      // Crudo: el candidato se arma sobre lo guardado, con el renglón original del contacto.
      const prompt = (await this.ia.configuracion(agente, { crudo: true }))?.prompt;
      if (prompt) activos.set(agente, { id: prompt.id, contenido: prompt.contenido });
    }
    return {
      calificadas: calificaciones.length,
      fallasPorCriterio: fallas.map((f) => ({ ...f, motivos: f.motivos.map(ocultar) })),
      votos: {
        positivos: contar('UP'),
        negativos: contar('DOWN'),
        comentarios: comentarios.map(ocultar),
      },
      setDorado: reporte
        ? { puntaje: reporte.puntaje, casos: reporte.casos.length, fallidos }
        : null,
      prompts: [...activos].map(([agente, p]) => ({ agente, contenido: p.contenido })),
      activos,
    };
  }

  /**
   * Los comentarios de los 👎 que van al modelo (Ley 1581, docs/03 §35). Solo con
   * la función encendida en Configuración (el `.env` es el freno, ADR-042); solo de clientes que cargó Interoffice (no de los que se
   * registraron solos, ADR-036) y que aceptaron la autorización de datos (si la versión cubre esta
   * finalidad es B70); uno
   * por conversación y sin repetidos; sin los que parecen órdenes o hablan de las políticas; y
   * sorteados en toda la ventana, para que nadie llene la evidencia con votos seguidos.
   */
  private async comentarios(desde: Date): Promise<string[]> {
    if (!(await this.ajustes.encendida('comentariosOptimizador'))) return [];
    const filas = await this.bd.feedback.findMany({
      where: {
        createdAt: { gte: desde },
        valor: 'DOWN',
        comentario: { not: null },
        NOT: { comentario: TEXTO_SUPRIMIDO },
        conversacion: {
          suprimidaAt: null,
          // Un cliente que cargó Interoffice, que entró con su contraseña y aceptó la
          // autorización de datos. Quien se registró solo no cuenta: cualquiera se registra con
          // un documento inventado y llenaría la evidencia (B70, ADR-036).
          sesion: {
            otpVerificadoAt: { not: null },
            client: { habeasDataAt: { not: null }, origen: { not: 'REGISTRO' } },
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: COMENTARIOS_LEIDOS,
      select: { comentario: true, conversationId: true },
    });
    const conversaciones = new Set<string>();
    const vistos = new Set<string>();
    const elegibles: string[] = [];
    for (const fila of filas) {
      const texto = fila.comentario?.trim() ?? '';
      const clave = texto.toLowerCase().replace(/\s+/g, ' ');
      if (!texto || comentarioSospechoso(texto)) continue;
      if (conversaciones.has(fila.conversationId) || vistos.has(clave)) continue;
      conversaciones.add(fila.conversationId);
      vistos.add(clave);
      elegibles.push(texto);
    }
    // Fisher-Yates con el azar del sistema: la muestra no se puede predecir.
    for (let i = elegibles.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [elegibles[i], elegibles[j]] = [elegibles[j] as string, elegibles[i] as string];
    }
    return elegibles.slice(0, COMENTARIOS_MAXIMOS);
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
            ...origenConsola(),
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

  /**
   * Marca DESCARTADA una versión candidata que no quedó: no se borra, para que su corrida del set
   * dorado y la auditoría sigan diciendo qué se probó. El panel no la deja activar.
   */
  private async descartar(
    id: string,
    agente: AgenteOptimizable,
    motivo: MotivoDescarte,
    metricas: MetricasPropuesta | null,
    evalRunId: string | null,
  ): Promise<void> {
    await this.bd.$transaction(async (tx) => {
      const marcadas = await tx.promptVersion.updateMany({
        where: { id, estado: 'PROPUESTA' },
        data: { estado: 'DESCARTADA', ...(evalRunId ? { evalRunId } : {}) },
      });
      if (marcadas.count === 0) return;
      const { contenido } = await tx.promptVersion.findUniqueOrThrow({
        where: { id },
        select: { contenido: true },
      });
      await tx.auditLog.create({
        data: {
          actorId: null,
          accion: 'prompt.descartado',
          entidad: 'PromptVersion',
          entidadId: id,
          antes: { estado: 'PROPUESTA' },
          despues: {
            ...origenConsola(),
            agente,
            estado: 'DESCARTADA',
            motivo,
            huella: huellaPrompt(contenido),
            ...(metricas
              ? {
                  deltaPuntaje: metricas.deltaPuntaje,
                  mejoraron: metricas.mejoraron.length,
                  empeoraron: metricas.empeoraron.length,
                  criticasBase: metricas.base.criticas,
                  criticasCandidato: metricas.candidato.criticas,
                  criticasNuevas: metricas.criticasNuevas.length,
                  mismaConfiguracion: metricas.mismaConfiguracion,
                }
              : {}),
          },
        },
      });
    });
  }

  /**
   * Descarta los candidatos que dejó un proceso que murió antes de terminar (Ctrl+C dos veces,
   * un apagón): PROPUESTA del OPTIMIZADOR, sin propuesta y de más de un día.
   */
  private async limpiarHuerfanos(): Promise<void> {
    const huerfanos = await this.bd.promptVersion.findMany({
      where: {
        estado: 'PROPUESTA',
        autor: 'OPTIMIZADOR',
        agente: { in: [...AGENTES_OPTIMIZABLES] },
        createdAt: { lt: new Date(Date.now() - EDAD_HUERFANO_MS) },
        propuestas: { none: {} },
      },
      select: { id: true, agente: true },
      take: 100,
    });
    for (const h of huerfanos) {
      await this.descartar(h.id, h.agente as AgenteOptimizable, 'HUERFANO', null, null);
    }
  }

  /** Si la BD tiene admins o clientes reales: la consola pide `--confirmar` (docs/03 §35). */
  async bdConDatosReales(): Promise<boolean> {
    const [admins, clientes] = await Promise.all([
      this.bd.adminUser.count(),
      this.bd.client.count({ where: { esPrueba: false } }),
    ]);
    return admins + clientes > 0;
  }

  /** Una llamada al modelo de gama alta que no dejó propuesta: queda su rastro, sin texto. */
  private async auditarSinPropuesta(estado: 'RESPUESTA_INVALIDA' | 'SIN_PROPUESTA') {
    await this.bd.auditLog.create({
      data: {
        actorId: null,
        accion: 'optimizador.sin_propuesta',
        entidad: 'ImprovementProposal',
        entidadId: null,
        despues: { ...origenConsola(), estado },
      },
    });
  }

  /**
   * Un cambio rechazado en código queda en la auditoría con su motivo y la huella de lo que pidió
   * el modelo (no el texto: puede traer lo que se quiso colar), y en el log sin contenido.
   */
  private async auditarRechazo(
    agente: string,
    rechazo: RechazoOptimizador,
    cambios: unknown,
    cambio?: number,
  ): Promise<void> {
    this.registro.warn({ evento: 'optimizador.rechazo', agente, rechazo });
    await this.bd.auditLog.create({
      data: {
        actorId: null,
        accion: 'propuesta.rechazada',
        entidad: 'ImprovementProposal',
        entidadId: null,
        despues: {
          ...origenConsola(),
          agente,
          rechazo,
          ...(cambio === undefined ? {} : { cambio }),
          huellaCambios: huellaCambios(cambios),
        },
      },
    });
  }
}
