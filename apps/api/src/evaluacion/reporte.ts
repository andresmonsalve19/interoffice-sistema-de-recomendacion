import { AGENTES_CONVERSACIONALES, esModeloValido, PROVEEDORES_IA } from '@interoffice/ai';
import { z } from 'zod';
import { MEMORIA_VACIA } from '../memoria/huella.js';

/**
 * El reporte de una corrida del set dorado y su comparación con otra (tarea 7.2, ADR-026). Es
 * lo que sube el flujo `evaluaciones.yml` como artefacto y lo que se guarda en
 * `EvalRun.resultados`. No lleva los textos de las conversaciones (son del catálogo ficticio,
 * pero pesan y no hacen falta para comparar): para revisarlos está `evaluar --detalle`.
 *
 * Un reporte base puede venir de un artefacto que no hicimos nosotros (`--base`): el esquema
 * restringe los ids, los agentes, los proveedores y los modelos, y el markdown escapa lo demás.
 */

const esquemaCasoReporte = z.object({
  id: z.string().regex(/^[A-Z]\d{2,3}$/),
  titulo: z.string().max(200),
  aprobado: z.boolean(),
  fallas: z.array(z.string().max(200)).max(50),
  tokensEntrada: z.number().int().min(0),
  tokensSalida: z.number().int().min(0),
  error: z.string().max(100).optional(),
});

const esquemaModeloReporte = z
  .object({
    agente: z.enum(AGENTES_CONVERSACIONALES),
    proveedor: z.enum(PROVEEDORES_IA),
    modelo: z.string().max(100),
  })
  .refine((m) => esModeloValido(m.proveedor, m.modelo), { path: ['modelo'] });

export const esquemaReporte = z.object({
  versionSet: z.number().int().min(1),
  huellaSet: z.string().regex(/^[0-9a-f]{64}$/),
  fecha: z.iso.datetime(),
  puntaje: z.number().min(0).max(100),
  minimo: z.number().min(0).max(100),
  aprobado: z.boolean(),
  promptVersionId: z.uuid().nullable(),
  /** Si se corrieron todos los casos del set (sin `--casos` ni tope de tokens). */
  completa: z.boolean(),
  modelos: z.array(esquemaModeloReporte).max(10),
  /**
   * El prompt activo de cada agente del chat al empezar (7.3): el optimizador solo compara
   * corridas con los mismos prompts, salvo el del candidato. Las corridas viejas no lo tienen.
   */
  prompts: z
    .array(z.object({ agente: z.enum(AGENTES_CONVERSACIONALES), promptVersionId: z.uuid() }))
    .max(10)
    .optional(),
  /**
   * La huella de los casos activos de la memoria al empezar (7.5): los ejemplos cambian lo que
   * responde el asesor. Las corridas de antes no la tienen: su memoria estaba vacía.
   */
  memoria: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  casos: z.array(esquemaCasoReporte).max(500),
});

export type CasoReporte = z.infer<typeof esquemaCasoReporte>;
export type ModeloReporte = z.infer<typeof esquemaModeloReporte>;
export type Reporte = z.infer<typeof esquemaReporte>;

export interface Comparacion {
  /** Misma versión y misma huella del set: si no, solo se muestran los puntajes. */
  comparable: boolean;
  motivo: string | null;
  deltaPuntaje: number;
  /** Aprobaban en la base y ya no. */
  empeoraron: CasoReporte[];
  /** Fallaban en la base y ahora aprueban. */
  mejoraron: CasoReporte[];
  /** Fallan en las dos. */
  siguenFallando: CasoReporte[];
  /** Están en una corrida y no en la otra (una corrida con `--casos`). */
  soloEnActual: string[];
  soloEnBase: string[];
  /** Los puntajes salen de casos distintos: su diferencia no dice si mejoró. */
  casosDistintos: boolean;
  /** El prompt del asesor no es el mismo de la base. */
  promptCambio: boolean;
  /** Los casos activos de la memoria no son los mismos de la base (7.5). */
  memoriaCambio: boolean;
  tokensActual: number;
  tokensBase: number;
  modelosCambiaron: boolean;
}

const tokens = (r: Reporte) =>
  r.casos.reduce((suma, c) => suma + c.tokensEntrada + c.tokensSalida, 0);

const firmaModelos = (r: Reporte) =>
  r.modelos
    .map((m) => `${m.agente}:${m.proveedor}:${m.modelo}`)
    .sort()
    .join('|');

export function compararCorridas(actual: Reporte, base: Reporte): Comparacion {
  const deltaPuntaje = Math.round((actual.puntaje - base.puntaje) * 100) / 100;
  const comunes = {
    deltaPuntaje,
    tokensActual: tokens(actual),
    tokensBase: tokens(base),
    modelosCambiaron: firmaModelos(actual) !== firmaModelos(base),
    promptCambio: actual.promptVersionId !== base.promptVersionId,
    memoriaCambio: (actual.memoria ?? MEMORIA_VACIA) !== (base.memoria ?? MEMORIA_VACIA),
  };
  if (actual.versionSet !== base.versionSet || actual.huellaSet !== base.huellaSet) {
    return {
      ...comunes,
      comparable: false,
      motivo:
        actual.versionSet !== base.versionSet
          ? `La base es del set v${base.versionSet} y esta corrida del v${actual.versionSet}.`
          : 'La base es de la misma versión del set con otros casos (huella distinta).',
      empeoraron: [],
      mejoraron: [],
      siguenFallando: [],
      soloEnActual: [],
      soloEnBase: [],
      casosDistintos: true,
    };
  }
  const enBase = new Map(base.casos.map((c) => [c.id, c]));
  const enActual = new Set(actual.casos.map((c) => c.id));
  const empeoraron: CasoReporte[] = [];
  const mejoraron: CasoReporte[] = [];
  const siguenFallando: CasoReporte[] = [];
  const soloEnActual: string[] = [];
  for (const caso of actual.casos) {
    const anterior = enBase.get(caso.id);
    if (!anterior) soloEnActual.push(caso.id);
    else if (anterior.aprobado && !caso.aprobado) empeoraron.push(caso);
    else if (!anterior.aprobado && caso.aprobado) mejoraron.push(caso);
    else if (!caso.aprobado) siguenFallando.push(caso);
  }
  const soloEnBase = base.casos.filter((c) => !enActual.has(c.id)).map((c) => c.id);
  return {
    ...comunes,
    comparable: true,
    motivo: null,
    empeoraron,
    mejoraron,
    siguenFallando,
    soloEnActual,
    soloEnBase,
    casosDistintos: soloEnActual.length > 0 || soloEnBase.length > 0,
  };
}

/**
 * Texto para el markdown: en una línea y con los signos de markdown y de HTML escapados, para que
 * un reporte base hecho a mano no meta enlaces, imágenes ni etiquetas en el resumen.
 */
const celda = (texto: string) =>
  texto
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\`*_[\]()<>!#|~]/g, (signo) => `\\${signo}`);

const ids = (lista: readonly string[]) => celda(lista.join(', ')) || 'ninguno';

const numero = (n: number) => n.toLocaleString('es-CO');

const signo = (n: number) => (n > 0 ? `+${numero(n)}` : numero(n));

function tablaCasos(casos: readonly CasoReporte[]): string[] {
  return [
    '| Caso | Título | Fallas |',
    '|---|---|---|',
    ...casos.map((c) => `| ${celda(c.id)} | ${celda(c.titulo)} | ${celda(c.fallas.join(', '))} |`),
  ];
}

function modelos(r: Reporte): string {
  if (r.modelos.length === 0) return 'sin configurar';
  return r.modelos.map((m) => `${m.agente}: ${m.proveedor} ${m.modelo}`).join(' / ');
}

/** El reporte en markdown, con la comparación si la hay (para el resumen del flujo de CI). */
export function reporteMarkdown(actual: Reporte, base?: Reporte): string {
  const aprobados = actual.casos.filter((c) => c.aprobado).length;
  const lineas = [
    `## Set dorado v${actual.versionSet}: ${actual.aprobado ? 'aprobado' : 'no aprobado'}`,
    '',
    `- Puntaje: **${numero(actual.puntaje)} %** (${aprobados} de ${actual.casos.length}; mínimo ${numero(actual.minimo)} %)`,
    `- Tokens: ${numero(tokens(actual))}`,
    `- Modelos: ${celda(modelos(actual))}`,
    `- Huella del set: \`${actual.huellaSet.slice(0, 12)}\``,
  ];
  if (!actual.completa) {
    lineas.push('- Corrida parcial: no se corrieron todos los casos del set.');
  }
  if (base) {
    const c = compararCorridas(actual, base);
    lineas.push(
      '',
      `### Frente a la base del ${base.fecha.slice(0, 10)}`,
      '',
      `- Puntaje: ${numero(base.puntaje)} % → ${numero(actual.puntaje)} % (${signo(c.deltaPuntaje)} puntos)`,
      `- Tokens: ${numero(c.tokensBase)} → ${numero(c.tokensActual)} (${signo(c.tokensActual - c.tokensBase)})`,
    );
    if (c.modelosCambiaron) lineas.push(`- Modelos de la base: ${celda(modelos(base))}`);
    if (c.promptCambio) lineas.push('- El prompt del asesor no es el mismo de la base.');
    if (c.memoriaCambio) {
      lineas.push('- Los casos de la memoria del asesor no son los mismos de la base.');
    }
    if (c.comparable && c.casosDistintos) {
      lineas.push(
        '- Las corridas tienen casos distintos: la diferencia de puntaje no dice si mejoró.',
      );
    }
    if (!c.comparable) {
      lineas.push('', `Los casos no se comparan uno a uno: ${c.motivo ?? ''}`);
    } else {
      if (c.empeoraron.length > 0) {
        lineas.push(
          '',
          `#### Empeoraron (${c.empeoraron.length})`,
          '',
          ...tablaCasos(c.empeoraron),
        );
      }
      if (c.mejoraron.length > 0) {
        lineas.push('', `#### Mejoraron (${c.mejoraron.length})`, '');
        lineas.push(...c.mejoraron.map((m) => `- ${celda(m.id)} ${celda(m.titulo)}`));
      }
      if (c.siguenFallando.length > 0) {
        lineas.push(
          '',
          `#### Siguen fallando (${c.siguenFallando.length})`,
          '',
          ids(c.siguenFallando.map((m) => m.id)),
        );
      }
      if (c.empeoraron.length === 0 && c.mejoraron.length === 0) {
        lineas.push('', 'Ningún caso cambió de resultado.');
      }
      if (c.soloEnActual.length > 0 || c.soloEnBase.length > 0) {
        lineas.push(
          '',
          `Casos solo en esta corrida: ${ids(c.soloEnActual)}. ` +
            `Solo en la base: ${ids(c.soloEnBase)}.`,
        );
      }
    }
  }
  const fallan = actual.casos.filter((c) => !c.aprobado);
  if (fallan.length > 0) {
    lineas.push('', `### Casos que fallan (${fallan.length})`, '', ...tablaCasos(fallan));
  }
  return `${lineas.join('\n')}\n`;
}
