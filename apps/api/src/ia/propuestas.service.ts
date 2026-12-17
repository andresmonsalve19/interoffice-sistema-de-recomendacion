import { Inject, Injectable } from '@nestjs/common';
import { AGENTES_CONVERSACIONALES, AGENTES_OPTIMIZABLES, tocaPoliticas } from '@interoffice/ai';
import type {
  AgenteIA,
  AutorPrompt,
  ClientePrisma,
  EstadoPropuesta,
  Prisma,
} from '@interoffice/db';
import { z } from 'zod';
import { AjustesService } from '../ajustes/ajustes.service.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { noEncontrado, traducirErrorBd } from '../comun/bd.js';
import { ErrorApi } from '../comun/error-api.js';
import { PRISMA } from '../configuracion.js';
import { firmaMemoria, firmaModelos, firmaPrompts } from '../evaluacion/firmas.js';
import { huellaSetDorado, SET_DORADO, VERSION_SET_DORADO } from '../evaluacion/set-dorado.js';
import { huellaMemoria } from '../memoria/huella.js';
import { bloquearAgente } from './candado.js';
import { huellaPrompt, PromptsService } from './prompts.service.js';

/** Propuestas por página en el listado del panel. */
export const PROPUESTAS_POR_PAGINA = 25;
/**
 * Días que vale la medición de una propuesta: el catálogo, el stock y los precios cambian, y el
 * set dorado medido hace mucho ya no dice cómo responde hoy. Provisional (context/12 B71).
 */
export const VIGENCIA_MEDICION_DIAS = 30;
const DIA_MS = 86_400_000;

const NO_EXISTE = 'La propuesta no existe.';
const REVISADA_A_LA_VEZ = 'Otra revisión de este agente pasó al mismo tiempo. Revise y repita.';

/** Por qué una propuesta pendiente ya no se puede aprobar (el mismo motivo en el detalle). */
export type Vigencia =
  | { vigente: true }
  | { vigente: false; codigo: 'base_cambio' | 'medicion_vencida'; mensaje: string };

/**
 * Lo que el optimizador guardó como evidencia (7.3). Es JSON: al panel solo sale lo que cumple
 * estas formas, sin campos de más (si mañana se guarda otra cosa, no se publica sin decidirlo).
 */
const esquemaGrupo = z.object({
  patron: z.string(),
  agente: z.string(),
  criterios: z.array(z.string()),
  casos: z.number(),
});
const esquemaCorrida = z.object({
  puntaje: z.number(),
  entera: z.boolean(),
  criticas: z.number(),
  errores: z.number(),
  tokens: z.number(),
  fecha: z.string(),
});
const esquemaMetricas = z.object({
  base: esquemaCorrida,
  candidato: esquemaCorrida,
  deltaPuntaje: z.number(),
  mejoraron: z.array(z.string()),
  empeoraron: z.array(z.string()),
  criticasNuevas: z.array(z.string()),
});
const esquemaFuentes = z.object({
  ventanaDias: z.number(),
  calificadas: z.number(),
  negativos: z.number(),
  positivos: z.number(),
  comentarios: z.number(),
});

/** El valor si cumple el esquema; si no, `null` (la página no se cae por una evidencia rota). */
function leer<T>(esquema: z.ZodType<T>, valor: unknown): T | null {
  const leido = esquema.safeParse(valor);
  return leido.success ? leido.data : null;
}

const objeto = (valor: unknown): Record<string, unknown> =>
  typeof valor === 'object' && valor !== null && !Array.isArray(valor)
    ? (valor as Record<string, unknown>)
    : {};

/** El delta de puntaje de la evidencia, si es un número. */
function deltaDe(evidencia: unknown): number | null {
  const delta = objeto(objeto(evidencia).metricas)['deltaPuntaje'];
  return typeof delta === 'number' && Number.isFinite(delta) ? delta : null;
}

/**
 * Desde cuándo cuenta la vigencia: la medición más vieja de las dos corridas (con `--sin-base`
 * la base puede ser de días antes que la propuesta), o la creación si la evidencia no lo dice.
 */
function inicioMedicion(creada: Date, evidencia: unknown): Date {
  const metricas = objeto(objeto(evidencia).metricas);
  const fechas = [metricas['base'], metricas['candidato']]
    .map((c) => objeto(c)['fecha'])
    .flatMap((f) => (typeof f === 'string' ? [new Date(f).getTime()] : []))
    .filter(Number.isFinite);
  return new Date(Math.min(creada.getTime(), ...fechas));
}

/**
 * Los números de línea del diff (desde 0) que agregan algo que habla de lo que cuidan las reglas
 * de negocio (precios, garantía, despachos…) o abre una excepción: el panel los resalta para que
 * el admin los lea con más cuidado (ADR-027, docs/03 §35). Lo calcula el servidor.
 */
export function lineasDePoliticas(diff: string): number[] {
  return diff
    .split('\n')
    .flatMap((linea, i) => (linea.startsWith('+') && tocaPoliticas(linea.slice(1)) ? [i] : []));
}

/**
 * Las propuestas del optimizador en el panel (tarea 7.4, ADR-028). Aprobar publica el prompt
 * candidato solo si lo medido sigue valiendo: la base es aún la activa, nadie cambió un modelo ni
 * otro prompt, el set dorado es el mismo y la medición no es vieja. Rechazar la descarta. Ninguna
 * ruta corre el optimizador (sigue siendo solo de la consola).
 */
@Injectable()
export class PropuestasService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
    @Inject(PromptsService) private readonly prompts: PromptsService,
    @Inject(AjustesService) private readonly ajustes: AjustesService,
  ) {}

  /** Días que vale una medición (Configuración, ADR-042; 30 como máximo). */
  private async diasVigencia(): Promise<number> {
    return (await this.ajustes.leer('ia')).diasVigenciaMedicion;
  }

  async listar(filtro: { estado?: EstadoPropuesta | undefined; pagina: number }) {
    const where = filtro.estado ? { estado: filtro.estado } : {};
    const [filas, total, pendientes] = await Promise.all([
      this.bd.improvementProposal.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (filtro.pagina - 1) * PROPUESTAS_POR_PAGINA,
        take: PROPUESTAS_POR_PAGINA,
        select: {
          id: true,
          tipo: true,
          agente: true,
          estado: true,
          createdAt: true,
          revisadoAt: true,
          evidencia: true,
          promptVersion: { select: { version: true } },
          basePromptVersion: { select: { version: true } },
        },
      }),
      this.bd.improvementProposal.count({ where }),
      this.bd.improvementProposal.count({ where: { estado: 'PENDIENTE' } }),
    ]);
    return {
      filas: filas.map(({ evidencia, promptVersion, basePromptVersion, ...fila }) => ({
        ...fila,
        deltaPuntaje: deltaDe(evidencia),
        version: promptVersion?.version ?? null,
        versionBase: basePromptVersion?.version ?? null,
      })),
      total,
      pendientes,
      porPagina: PROPUESTAS_POR_PAGINA,
    };
  }

  /** La propuesta con todo lo que el admin necesita para decidir. */
  async detalle(id: string) {
    const fila = await this.bd.improvementProposal.findUnique({
      where: { id },
      select: {
        id: true,
        tipo: true,
        agente: true,
        estado: true,
        diff: true,
        justificacion: true,
        evidencia: true,
        createdAt: true,
        revisadoAt: true,
        revisadoPor: { select: { nombre: true } },
        promptVersionId: true,
        basePromptVersionId: true,
        promptVersion: {
          select: {
            id: true,
            agente: true,
            autor: true,
            version: true,
            estado: true,
            contenido: true,
            evalRunId: true,
          },
        },
        basePromptVersion: {
          select: { id: true, version: true, estado: true, contenido: true },
        },
      },
    });
    if (!fila) throw noEncontrado(NO_EXISTE);
    const evidencia = objeto(fila.evidencia);
    const vigencia: Vigencia | null =
      fila.estado === 'PENDIENTE' ? await this.vigencia(this.bd, fila) : null;
    return {
      id: fila.id,
      tipo: fila.tipo,
      agente: fila.agente,
      estado: fila.estado,
      diff: fila.diff,
      lineasPoliticas: lineasDePoliticas(fila.diff),
      justificacion: fila.justificacion,
      diagnostico: typeof evidencia['diagnostico'] === 'string' ? evidencia['diagnostico'] : null,
      grupos: leer(z.array(esquemaGrupo), evidencia['grupos']) ?? [],
      metricas: leer(esquemaMetricas, evidencia['metricas']),
      fuentes: leer(esquemaFuentes, evidencia['fuentes']),
      createdAt: fila.createdAt,
      revisadoAt: fila.revisadoAt,
      revisadoPor: fila.revisadoPor?.nombre ?? null,
      candidato: fila.promptVersion
        ? {
            id: fila.promptVersion.id,
            version: fila.promptVersion.version,
            estado: fila.promptVersion.estado,
            contenido: fila.promptVersion.contenido,
            huella: huellaPrompt(fila.promptVersion.contenido),
          }
        : null,
      base: fila.basePromptVersion
        ? {
            id: fila.basePromptVersion.id,
            version: fila.basePromptVersion.version,
            estado: fila.basePromptVersion.estado,
          }
        : null,
      vigencia,
      venceAt: new Date(
        inicioMedicion(fila.createdAt, fila.evidencia).getTime() +
          (await this.diasVigencia()) * DIA_MS,
      ),
    };
  }

  /**
   * Publica el prompt candidato. `huella` es la del texto que vio el admin. Todo en una
   * transacción con los mismos candados que la transacción final del optimizador (el suyo y los
   * de los agentes del chat, en orden): nadie cambia un prompt ni un modelo mientras se revisa.
   */
  async aprobar(id: string, huella: string, actor: Actor) {
    try {
      return await this.aprobarEn(id, huella, actor);
    } catch (error) {
      traducirErrorBd(error, { duplicado: REVISADA_A_LA_VEZ });
    }
  }

  private async aprobarEn(id: string, huella: string, actor: Actor) {
    return this.bd.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('optimizador'))`;
      for (const agente of [...AGENTES_CONVERSACIONALES].sort()) await bloquearAgente(tx, agente);
      const propuesta = await this.pendienteBloqueada(tx, id);
      const candidato = propuesta.promptVersion;
      if (!candidato || candidato.estado !== 'PROPUESTA' || !propuesta.agente) {
        throw new ErrorApi(
          409,
          'sin_candidato',
          'El prompt de esta propuesta ya no está disponible. Recházela.',
        );
      }
      if (huellaPrompt(candidato.contenido) !== huella) {
        throw new ErrorApi(
          409,
          'contenido_cambio',
          'El texto de esta propuesta cambió mientras la revisaba. Revíselo de nuevo.',
        );
      }
      const vigencia = await this.vigencia(tx, propuesta);
      if (!vigencia.vigente) throw new ErrorApi(409, vigencia.codigo, vigencia.mensaje);

      await this.prompts.activarEn(tx, candidato.id, huella, actor, { propuesta: true });
      await tx.improvementProposal.update({
        where: { id },
        data: { estado: 'APROBADA', revisadoPorId: actor.actorId, revisadoAt: new Date() },
      });
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'propuesta.aprobada',
          entidad: 'ImprovementProposal',
          entidadId: id,
          antes: { estado: 'PENDIENTE' },
          despues: {
            agente: propuesta.agente,
            estado: 'APROBADA',
            promptVersionId: candidato.id,
            basePromptVersionId: propuesta.basePromptVersionId,
          },
        },
        tx,
      );
      return { id, estado: 'APROBADA' as const, promptVersionId: candidato.id };
    });
  }

  /** La descarta: la propuesta queda RECHAZADA y su prompt, DESCARTADO (no se borra). */
  async rechazar(id: string, actor: Actor) {
    try {
      return await this.rechazarEn(id, actor);
    } catch (error) {
      traducirErrorBd(error, { duplicado: REVISADA_A_LA_VEZ });
    }
  }

  private async rechazarEn(id: string, actor: Actor) {
    return this.bd.$transaction(async (tx) => {
      // Primero el candado del optimizador, como aprobar y su transacción final; luego solo el del
      // agente de la propuesta (rechazar no lee la configuración de los demás). Mismo orden: sin
      // bloqueos cruzados.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('optimizador'))`;
      const agente = await tx.improvementProposal.findUnique({
        where: { id },
        select: { agente: true },
      });
      if (!agente) throw noEncontrado(NO_EXISTE);
      if (agente.agente) await bloquearAgente(tx, agente.agente);
      const propuesta = await this.pendienteBloqueada(tx, id);
      await tx.improvementProposal.update({
        where: { id },
        data: { estado: 'RECHAZADA', revisadoPorId: actor.actorId, revisadoAt: new Date() },
      });
      if (propuesta.promptVersion?.estado === 'PROPUESTA') {
        await tx.promptVersion.update({
          where: { id: propuesta.promptVersion.id },
          data: { estado: 'DESCARTADA' },
        });
        await this.auditoria.registrarCambio(
          {
            ...actor,
            accion: 'prompt.descartado',
            entidad: 'PromptVersion',
            entidadId: propuesta.promptVersion.id,
            antes: { estado: 'PROPUESTA' },
            despues: { estado: 'DESCARTADA' },
          },
          tx,
        );
      }
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'propuesta.rechazada',
          entidad: 'ImprovementProposal',
          entidadId: id,
          antes: { estado: 'PENDIENTE' },
          despues: { agente: propuesta.agente, estado: 'RECHAZADA' },
        },
        tx,
      );
      return { id, estado: 'RECHAZADA' as const };
    });
  }

  /** La propuesta bloqueada contra otra revisión a la vez, si sigue pendiente; si no, 404 o 409. */
  private async pendienteBloqueada(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT id FROM "ImprovementProposal" WHERE id = ${id}::uuid FOR UPDATE`;
    const propuesta = await tx.improvementProposal.findUnique({
      where: { id },
      select: {
        id: true,
        agente: true,
        estado: true,
        createdAt: true,
        evidencia: true,
        basePromptVersionId: true,
        promptVersion: {
          select: {
            id: true,
            agente: true,
            autor: true,
            estado: true,
            contenido: true,
            evalRunId: true,
          },
        },
      },
    });
    if (!propuesta) throw noEncontrado(NO_EXISTE);
    if (propuesta.estado !== 'PENDIENTE') {
      throw new ErrorApi(409, 'ya_revisada', 'Esta propuesta ya se aprobó o se rechazó.');
    }
    return propuesta;
  }

  /**
   * ¿Lo medido sigue valiendo? El candidato es del optimizador y del mismo agente; la base es aún
   * la activa del agente (y la de su configuración); la corrida es la del candidato, entera, del
   * set dorado de hoy y con los modelos y los prompts de hoy (sin contar el candidato, que corrió
   * como sustituto); y no pasó `VIGENCIA_MEDICION_DIAS` desde la medición más vieja.
   */
  private async vigencia(
    bd: Pick<Prisma.TransactionClient, 'promptVersion' | 'agentConfig' | 'evalRun' | '$queryRaw'>,
    propuesta: {
      agente: AgenteIA | null;
      createdAt: Date;
      evidencia: Prisma.JsonValue;
      basePromptVersionId: string | null;
      promptVersion: {
        id: string;
        agente: AgenteIA;
        autor: AutorPrompt;
        evalRunId: string | null;
      } | null;
    },
  ): Promise<Vigencia> {
    const vencida = (mensaje: string): Vigencia => ({
      vigente: false,
      codigo: 'medicion_vencida',
      mensaje,
    });
    const agente = propuesta.agente;
    const optimizables: readonly string[] = AGENTES_OPTIMIZABLES;
    if (!agente || !optimizables.includes(agente) || !propuesta.basePromptVersionId) {
      return vencida('La propuesta no dice sobre qué prompt se hizo. Recházela.');
    }
    const candidato = propuesta.promptVersion;
    if (!candidato || candidato.agente !== agente || candidato.autor !== 'OPTIMIZADOR') {
      return vencida('El prompt de esta propuesta no corresponde a su agente. Recházela.');
    }
    const [activa, config] = await Promise.all([
      bd.promptVersion.findFirst({ where: { agente, estado: 'ACTIVA' }, select: { id: true } }),
      bd.agentConfig.findUnique({ where: { agente }, select: { promptVersionId: true } }),
    ]);
    if (
      activa?.id !== propuesta.basePromptVersionId ||
      config?.promptVersionId !== propuesta.basePromptVersionId
    ) {
      return {
        vigente: false,
        codigo: 'base_cambio',
        mensaje:
          'El prompt activo de este agente ya no es el que el optimizador cambió. Recházela: el optimizador puede proponer de nuevo sobre el activo.',
      };
    }
    const inicio = inicioMedicion(propuesta.createdAt, propuesta.evidencia);
    const dias = await this.diasVigencia();
    if (Date.now() - inicio.getTime() > dias * DIA_MS) {
      return vencida(
        `La medición tiene más de ${dias} días: el catálogo y los precios pudieron cambiar. Recházela y corra el optimizador de nuevo.`,
      );
    }
    const corrida = candidato.evalRunId
      ? await bd.evalRun.findUnique({
          where: { id: candidato.evalRunId },
          select: { promptVersionId: true, versionSet: true, resultados: true },
        })
      : null;
    const resultados = objeto(corrida?.resultados);
    if (
      !corrida ||
      corrida.promptVersionId !== candidato.id ||
      objeto(resultados['candidato'])['agente'] !== agente ||
      resultados['total'] !== SET_DORADO.length ||
      resultados['detenidaPorTope'] === true
    ) {
      return vencida(
        'La medición guardada no es la del set dorado entero con este prompt. Recházela y corra el optimizador de nuevo.',
      );
    }
    if (
      corrida.versionSet !== VERSION_SET_DORADO ||
      resultados['huellaSet'] !== huellaSetDorado()
    ) {
      return vencida(
        'El set dorado cambió desde que se midió esta propuesta. Recházela y corra el optimizador de nuevo.',
      );
    }
    const medidos = leerConfiguracion(resultados);
    const hoy = await bd.agentConfig.findMany({
      where: { agente: { in: [...AGENTES_CONVERSACIONALES] } },
      select: { agente: true, proveedor: true, modelo: true, promptVersionId: true },
    });
    const promptsHoy = hoy.flatMap((f) =>
      f.promptVersionId ? [{ agente: f.agente, promptVersionId: f.promptVersionId }] : [],
    );
    if (
      !medidos ||
      firmaModelos(hoy) !== firmaModelos(medidos.modelos) ||
      firmaPrompts(promptsHoy) !== firmaPrompts(medidos.prompts)
    ) {
      return vencida(
        'Un modelo o el prompt de otro agente cambió desde que se midió esta propuesta. Recházela y corra el optimizador de nuevo.',
      );
    }
    // Los casos de la memoria (7.5) también cambian lo que responde el asesor.
    if ((await huellaMemoria(bd)) !== firmaMemoria(medidos.memoria)) {
      return vencida(
        'La memoria de casos cambió desde que se midió esta propuesta. Recházela y corra el optimizador de nuevo.',
      );
    }
    return { vigente: true };
  }
}

/**
 * Los modelos, los prompts y la huella de la memoria con que corrió el candidato, o `null` si la
 * corrida no los trae bien. Sin huella (de antes de la 7.5), la memoria estaba vacía.
 */
function leerConfiguracion(resultados: Record<string, unknown>): {
  modelos: { agente: string; proveedor: string; modelo: string }[];
  prompts: { agente: string; promptVersionId: string }[];
  memoria: string | undefined;
} | null {
  const { modelos, prompts, memoria } = resultados;
  if (!Array.isArray(modelos) || !Array.isArray(prompts)) return null;
  if (memoria !== undefined && (typeof memoria !== 'string' || !/^[0-9a-f]{64}$/.test(memoria))) {
    return null;
  }
  const texto = (v: unknown): v is string => typeof v === 'string';
  const filasModelos = modelos.map(objeto);
  const filasPrompts = prompts.map(objeto);
  if (
    !filasModelos.every((m) => texto(m['agente']) && texto(m['proveedor']) && texto(m['modelo'])) ||
    !filasPrompts.every((p) => texto(p['agente']) && texto(p['promptVersionId']))
  ) {
    return null;
  }
  return {
    modelos: filasModelos.map((m) => ({
      agente: m['agente'] as string,
      proveedor: m['proveedor'] as string,
      modelo: m['modelo'] as string,
    })),
    prompts: filasPrompts.map((p) => ({
      agente: p['agente'] as string,
      promptVersionId: p['promptVersionId'] as string,
    })),
    memoria,
  };
}
