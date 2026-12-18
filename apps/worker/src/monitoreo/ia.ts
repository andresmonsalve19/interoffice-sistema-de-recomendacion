/**
 * «Chat con la IA» en Uptime Kuma (ADR-049): la API revisa cada 5 minutos si el asesor puede
 * responder (solo ella descifra las claves) y deja el resultado en la cola `monitoreo.ia`. El
 * worker, el único en la red `aviso-kuma`, se lo dice al monitor Push de `KUMA_PUSH_IA`. Si la
 * API o el worker se caen, Kuma deja de recibir latidos y avisa solo.
 */
import { COLA_MONITOR_IA, OPCIONES_COLA_MONITOR_IA } from '@interoffice/shared';
import type { PgBoss } from 'pg-boss';
import { z } from 'zod';
import type { AvisarKuma } from '../aviso-kuma.js';

/** Un resultado más viejo ya no dice cómo está el chat: el siguiente llega en 5 minutos. */
export const VIGENCIA_RESULTADO_MS = 4 * 60_000;

const esquemaResultado = z.object({
  estado: z.enum(['up', 'down']),
  mensaje: z
    .string()
    .max(200)
    .regex(/^[^\r\n]*$/),
});

/** Como en cupo-brevo.ts: dos workers que arrancan a la vez no fallan al crear la cola. */
async function asegurarCola(boss: PgBoss) {
  if (!(await boss.getQueue(COLA_MONITOR_IA))) {
    const creada = await boss
      .createQueue(COLA_MONITOR_IA, OPCIONES_COLA_MONITOR_IA)
      .then(() => true)
      .catch(async (error: unknown) => {
        if (!(await boss.getQueue(COLA_MONITOR_IA))) throw error;
        return false;
      });
    if (creada) return;
  }
  await boss.updateQueue(COLA_MONITOR_IA, OPCIONES_COLA_MONITOR_IA);
}

/**
 * Atiende la cola. Sin monitor (`avisar` nulo) no la atiende: la API tampoco encola, porque el
 * compose le pone `MONITOR_IA` solo con `KUMA_PUSH_IA`, y lo que quede vence solo.
 */
export async function iniciarMonitorIa(
  boss: PgBoss,
  avisar: AvisarKuma | null,
  log: (texto: string) => void,
  ahora: () => number = Date.now,
): Promise<boolean> {
  if (!avisar) return false;
  await asegurarCola(boss);
  await boss.work(COLA_MONITOR_IA, { localConcurrency: 1, includeMetadata: true }, async (jobs) => {
    for (const job of jobs) {
      const datos = esquemaResultado.safeParse(job.data);
      if (!datos.success) {
        log(`[monitoreo] resultado del chat inválido (${job.id}).`);
        continue;
      }
      if (ahora() - job.createdOn.getTime() > VIGENCIA_RESULTADO_MS) continue;
      await avisar(datos.data.estado, datos.data.mensaje);
    }
  });
  return true;
}
