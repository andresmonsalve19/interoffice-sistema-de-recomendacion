/**
 * Las colas de la importación masiva (ADR-009). Un solo job a la vez **entre las tres colas**:
 * cada lectura usa un hilo con su tope de memoria, y dos a la vez no caben en el límite del
 * contenedor. Sin reintentos: un error de formato no se arregla repitiendo, y aplicar dos veces
 * no debe pasar (el estado de la BD lo impide de todos modos). Corre una sola réplica.
 */
import type { ClientePrisma } from '@interoffice/db';
import {
  COLA_ANALIZAR,
  COLA_APLICAR,
  COLA_LIMPIAR,
  OPCIONES_COLA_IMPORTACION,
  type TrabajoAnalisis,
  type TrabajoAplicacion,
} from '@interoffice/shared';
import type { PgBoss } from 'pg-boss';
import { z } from 'zod';
import {
  analizar,
  aplicar,
  limpiar,
  recuperarInterrumpidas,
  TIEMPO_MAXIMO_EN_CURSO_MS,
  TIEMPO_MAXIMO_JOB_MS,
  type OpcionesProceso,
} from './procesar.js';

// pg-boss cuenta el vencimiento desde que entrega el job, también mientras espera en la fila: no
// debe vencer uno que sigue trabajando. Y la limpieza no debe dar por interrumpido uno que pg-boss
// todavía considera vivo.
const VENCIMIENTO_MS = OPCIONES_COLA_IMPORTACION.expireInSeconds * 1000;
if (VENCIMIENTO_MS <= TIEMPO_MAXIMO_JOB_MS || VENCIMIENTO_MS >= TIEMPO_MAXIMO_EN_CURSO_MS) {
  throw new Error('El vencimiento de las colas no cubre el tiempo máximo de un job.');
}

/** Cada hora, al minuto 7 (hora de Colombia). */
const CRON_LIMPIEZA = '7 * * * *';

const uuid = z.uuid();
const esquemaTrabajo = z.object({ importacionId: uuid });

/** Corre las tareas de una en una, en el orden en que llegan, aunque vengan de colas distintas. */
export function crearFila() {
  let ultima: Promise<unknown> = Promise.resolve();
  return <T>(tarea: () => Promise<T>): Promise<T> => {
    const esta = ultima.then(tarea);
    ultima = esta.catch(() => undefined);
    return esta;
  };
}

/**
 * `createQueue` no es idempotente en pg-boss 12: solo se crea la que falta. La que ya existe se
 * pone al día con las opciones de este código (la creó una versión anterior, o la API).
 */
async function asegurarCola(boss: PgBoss, nombre: string) {
  if (await boss.getQueue(nombre)) await boss.updateQueue(nombre, OPCIONES_COLA_IMPORTACION);
  else await boss.createQueue(nombre, OPCIONES_COLA_IMPORTACION);
}

export async function iniciarColas(boss: PgBoss, bd: ClientePrisma, op: OpcionesProceso) {
  for (const cola of [COLA_ANALIZAR, COLA_APLICAR, COLA_LIMPIAR]) await asegurarCola(boss, cola);
  const cortadas = await recuperarInterrumpidas(bd, op);
  if (cortadas > 0) op.log?.(`[importaciones] ${cortadas} análisis interrumpidos al reiniciar.`);

  const enFila = crearFila();
  await boss.work<TrabajoAnalisis>(COLA_ANALIZAR, { localConcurrency: 1 }, async (jobs) => {
    for (const job of jobs) {
      const datos = esquemaTrabajo.safeParse(job.data);
      if (datos.success) await enFila(() => analizar(bd, datos.data.importacionId, op));
      else op.log?.(`[importaciones] trabajo de análisis inválido (${job.id}).`);
    }
  });
  await boss.work<TrabajoAplicacion>(COLA_APLICAR, { localConcurrency: 1 }, async (jobs) => {
    for (const job of jobs) {
      const datos = esquemaTrabajo.safeParse(job.data);
      if (datos.success) await enFila(() => aplicar(bd, datos.data.importacionId, op));
      else op.log?.(`[importaciones] trabajo de aplicación inválido (${job.id}).`);
    }
  });
  await boss.work(COLA_LIMPIAR, { localConcurrency: 1 }, async () => {
    const r = await enFila(() => limpiar(bd, op));
    if (r.vencidas + r.interrumpidas + r.huerfanos > 0) {
      op.log?.(
        `[importaciones] limpieza: ${r.vencidas} vencidas, ${r.interrumpidas} interrumpidas, ${r.huerfanos} archivos huérfanos.`,
      );
    }
  });
  await boss.schedule(COLA_LIMPIAR, CRON_LIMPIEZA, null, { tz: 'America/Bogota' });
}
