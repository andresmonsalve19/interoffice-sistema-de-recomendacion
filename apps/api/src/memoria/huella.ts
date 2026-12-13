import { createHash } from 'node:crypto';
import type { Prisma } from '@interoffice/db';

const sha256 = (texto: string) => createHash('sha256').update(texto).digest('hex');

/** La huella de una memoria sin casos: la de todas las corridas de antes de la 7.5. */
export const MEMORIA_VACIA = sha256('');

/**
 * La huella de los casos activos del asesor (tarea 7.5, ADR-029): los ejemplos cambian lo que
 * responde el asesor, así que una medición del set dorado solo vale con la misma memoria con que
 * se hizo. Lleva el modelo del vector: con otro modelo de embeddings el caso ya no se encuentra.
 */
export async function huellaMemoria(
  bd: Pick<Prisma.TransactionClient, '$queryRaw'>,
): Promise<string> {
  // En SQL: sirve igual con el cliente y con una transacción (los tipos de Prisma difieren).
  const [fila] = await bd.$queryRaw<{ ids: string }[]>`
    SELECT coalesce(string_agg(id::text || ':' || modelo, '|' ORDER BY id), '') AS ids
    FROM "SuccessCase" WHERE estado = 'ACTIVO' AND agente = 'ASESOR'`;
  return sha256(fila?.ids ?? '');
}
