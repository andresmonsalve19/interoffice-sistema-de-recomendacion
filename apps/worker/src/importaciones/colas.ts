/**
 * Las colas de la importación masiva (ADR-009). Un job a la vez por cola y sin reintentos: un
 * error de formato no se arregla repitiendo, y aplicar dos veces no debe pasar (el estado de la
 * BD lo impide de todos modos).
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
  TIEMPO_APLICACION_MS,
  type OpcionesProceso,
} from './procesar.js';

// pg-boss no debe dar por vencido un job mientras su transacción sigue abierta.
if (OPCIONES_COLA_IMPORTACION.expireInSeconds * 1000 <= TIEMPO_APLICACION_MS) {
  throw new Error('El vencimiento de las colas debe superar el tiempo de la aplicación.');
}

/** Cada hora, al minuto 7 (hora de Colombia). */
const CRON_LIMPIEZA = '7 * * * *';

const uuid = z.uuid();
const esquemaAnalisis = z.object({ importacionId: uuid });
const esquemaAplicacion = z.object({
  importacionId: uuid,
  actorId: uuid,
  ip: z.string().max(64).nullable(),
});

/** `createQueue` no es idempotente en pg-boss 12: solo se crea la que falta. */
async function asegurarCola(boss: PgBoss, nombre: string) {
  if (!(await boss.getQueue(nombre))) await boss.createQueue(nombre, OPCIONES_COLA_IMPORTACION);
}

export async function iniciarColas(boss: PgBoss, bd: ClientePrisma, op: OpcionesProceso) {
  for (const cola of [COLA_ANALIZAR, COLA_APLICAR, COLA_LIMPIAR]) await asegurarCola(boss, cola);

  await boss.work<TrabajoAnalisis>(COLA_ANALIZAR, { localConcurrency: 1 }, async (jobs) => {
    for (const job of jobs) {
      const datos = esquemaAnalisis.safeParse(job.data);
      if (datos.success) await analizar(bd, datos.data.importacionId, op);
      else op.log?.(`[importaciones] trabajo de análisis inválido (${job.id}).`);
    }
  });
  await boss.work<TrabajoAplicacion>(COLA_APLICAR, { localConcurrency: 1 }, async (jobs) => {
    for (const job of jobs) {
      const datos = esquemaAplicacion.safeParse(job.data);
      if (datos.success) await aplicar(bd, datos.data, op);
      else op.log?.(`[importaciones] trabajo de aplicación inválido (${job.id}).`);
    }
  });
  await boss.work(COLA_LIMPIAR, { localConcurrency: 1 }, async () => {
    const r = await limpiar(bd, op);
    if (r.vencidas + r.interrumpidas + r.huerfanos > 0) {
      op.log?.(
        `[importaciones] limpieza: ${r.vencidas} vencidas, ${r.interrumpidas} interrumpidas, ${r.huerfanos} archivos huérfanos.`,
      );
    }
  });
  await boss.schedule(COLA_LIMPIAR, CRON_LIMPIEZA, null, { tz: 'America/Bogota' });
}
