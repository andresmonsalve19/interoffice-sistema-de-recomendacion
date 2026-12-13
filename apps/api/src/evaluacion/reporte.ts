import { z } from 'zod';

/**
 * El reporte de una corrida del set dorado y su comparación con otra (tarea 7.2, ADR-026). Es
 * lo que sube el flujo `evaluaciones.yml` como artefacto y lo que se guarda en
 * `EvalRun.resultados`. No lleva los textos de las conversaciones (son del catálogo ficticio,
 * pero pesan y no hacen falta para comparar): para revisarlos está `evaluar --detalle`.
 */

const esquemaCasoReporte = z.object({
  id: z.string().max(10),
  titulo: z.string().max(200),
  aprobado: z.boolean(),
  fallas: z.array(z.string().max(200)).max(50),
  tokensEntrada: z.number().int().min(0),
  tokensSalida: z.number().int().min(0),
  error: z.string().max(100).optional(),
});

const esquemaModeloReporte = z.object({
  agente: z.string().max(20),
  proveedor: z.string().max(20),
  modelo: z.string().max(100),
});

export const esquemaReporte = z.object({
  versionSet: z.number().int().min(1),
  huellaSet: z.string().regex(/^[0-9a-f]{64}$/),
  fecha: z.iso.datetime(),
  puntaje: z.number().min(0).max(100),
  minimo: z.number().min(0).max(100),
  aprobado: z.boolean(),
  promptVersionId: z.string().max(40).nullable(),
  modelos: z.array(esquemaModeloReporte).max(10),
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
  return {
    ...comunes,
    comparable: true,
    motivo: null,
    empeoraron,
    mejoraron,
    siguenFallando,
    soloEnActual,
    soloEnBase: base.casos.filter((c) => !enActual.has(c.id)).map((c) => c.id),
  };
}

/** Para una tabla de markdown: sin barras ni saltos que la rompan. */
const celda = (texto: string) => texto.replaceAll('|', '\\|').replace(/\s+/g, ' ').trim();

const numero = (n: number) => n.toLocaleString('es-CO');

const signo = (n: number) => (n > 0 ? `+${numero(n)}` : numero(n));

function tablaCasos(casos: readonly CasoReporte[]): string[] {
  return [
    '| Caso | Título | Fallas |',
    '|---|---|---|',
    ...casos.map((c) => `| ${c.id} | ${celda(c.titulo)} | ${celda(c.fallas.join(', '))} |`),
  ];
}

function modelos(r: Reporte): string {
  if (r.modelos.length === 0) return 'sin configurar';
  return r.modelos.map((m) => `${m.agente}: ${m.proveedor} ${m.modelo}`).join(' · ');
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
        lineas.push(...c.mejoraron.map((m) => `- ${m.id} ${celda(m.titulo)}`));
      }
      if (c.empeoraron.length === 0 && c.mejoraron.length === 0) {
        lineas.push('', 'Ningún caso cambió de resultado.');
      }
      if (c.soloEnActual.length > 0 || c.soloEnBase.length > 0) {
        lineas.push(
          '',
          `Casos solo en esta corrida: ${c.soloEnActual.join(', ') || 'ninguno'}. ` +
            `Solo en la base: ${c.soloEnBase.join(', ') || 'ninguno'}.`,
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
