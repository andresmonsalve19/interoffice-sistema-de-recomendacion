import type { AgenteIA, Prisma } from '@interoffice/db';

/**
 * Candado de la transacción por agente: configurar el agente, crear una versión de su prompt y
 * activarla se hacen de a una. Así el prompt atado a la configuración es siempre el activo y los
 * números de versión no chocan.
 */
export async function bloquearAgente(tx: Prisma.TransactionClient, agente: AgenteIA) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`agente_ia:${agente}`}))`;
}
