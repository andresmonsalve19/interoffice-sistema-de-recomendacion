import type { ClientePrisma } from './cliente.js';
import { literalDeVector } from './embeddings.js';
import type { AgenteIA } from './generated/prisma/enums.js';

/**
 * La memoria de casos exitosos del asesor (tarea 7.5, ADR-029). Prisma no escribe el tipo
 * `vector`: el caso se inserta con SQL, con su vector, en una sola sentencia (la BD exige que un
 * caso activo lo tenga). Siempre con parámetros.
 */

export type ConsultasCasos = Pick<ClientePrisma, '$executeRaw' | '$queryRaw'>;

export interface CasoNuevo {
  /** UUIDv7 generado por quien llama (PostgreSQL 16 no tiene `uuidv7()`). */
  id: string;
  agente: AgenteIA;
  conversationId: string | null;
  consulta: string;
  respuesta: string;
  creadoPorId: string;
  modelo: string;
  vector: readonly number[];
}

/** Inserta un caso ACTIVO con su vector. */
export async function insertarCaso(prisma: ConsultasCasos, caso: CasoNuevo): Promise<void> {
  const vector = literalDeVector(caso.vector);
  await prisma.$executeRaw`
    INSERT INTO "SuccessCase"
      ("id", "agente", "conversationId", "consulta", "respuesta", "estado", "creadoPorId",
       "modelo", "vector")
    VALUES (${caso.id}::uuid, ${caso.agente}::"AgenteIA", ${caso.conversationId}::uuid,
      ${caso.consulta}, ${caso.respuesta}, 'ACTIVO', ${caso.creadoPorId}::uuid, ${caso.modelo},
      ${vector}::vector)`;
}

export interface CasoCercano {
  id: string;
  consulta: string;
  respuesta: string;
  /** Distancia coseno: 0 es idéntico, 2 es opuesto. */
  distancia: number;
}

/** Los casos que se pueden pedir de una vez: los ejemplos alargan el prompt. */
export const LIMITE_MAXIMO_CASOS = 5;

/**
 * Los casos activos del agente más cercanos a un vector, con vectores del mismo modelo y a lo
 * más `distanciaMaxima`. Búsqueda exacta, sin índice: son decenas o cientos de casos (ADR-029).
 */
export async function buscarCasosCercanos(
  prisma: ConsultasCasos,
  vector: readonly number[],
  opciones: { agente: AgenteIA; modelo: string; limite: number; distanciaMaxima: number },
): Promise<CasoCercano[]> {
  const { limite, distanciaMaxima } = opciones;
  if (!Number.isInteger(limite) || limite < 1 || limite > LIMITE_MAXIMO_CASOS) {
    throw new RangeError(`El límite debe ser un entero entre 1 y ${LIMITE_MAXIMO_CASOS}.`);
  }
  if (!Number.isFinite(distanciaMaxima) || distanciaMaxima <= 0 || distanciaMaxima > 2) {
    throw new RangeError('La distancia máxima debe estar entre 0 y 2.');
  }
  const consulta = literalDeVector(vector);
  return prisma.$queryRaw<CasoCercano[]>`
    SELECT "id", "consulta", "respuesta", "distancia"
    FROM (
      SELECT "id", "consulta", "respuesta",
             ("vector" <=> ${consulta}::vector)::float8 AS "distancia"
      FROM "SuccessCase"
      WHERE "estado" = 'ACTIVO' AND "agente" = ${opciones.agente}::"AgenteIA"
        AND "modelo" = ${opciones.modelo}
    ) AS c
    WHERE "distancia" <= ${distanciaMaxima}
    ORDER BY "distancia", "id"
    LIMIT ${limite}`;
}
