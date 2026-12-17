import { Prisma, type TipoCliente } from '@interoffice/db';
import { IP_EVALUACION } from '../asesor/sesion-evaluacion.js';

/**
 * Piezas de SQL del tablero del Inicio (etapa 9, ADR-044). Todo en parámetros: nada de lo que
 * llega en la consulta se pega al texto del SQL.
 */

/** Los filtros del tablero: la lista (1 o 2) y el tipo de cliente; `null` es «todos». */
export interface FiltroTablero {
  lista: number | null;
  tipo: TipoCliente | null;
}

/** Del instante `inicio` (incluido) al `fin` (excluido). */
export interface Instantes {
  inicio: Date;
  fin: Date;
}

/** Las sesiones de las evaluaciones (set dorado, optimizador) no son clientes. */
export const NO_EVALUACION = Prisma.sql`COALESCE(s."ipHash", '') <> ${IP_EVALUACION}`;

/** Lista y tipo, sobre la lista `numero` y el cliente `cl` de la consulta. */
export function porListaYTipo(f: FiltroTablero, numero: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(${f.lista}::int IS NULL OR ${numero} = ${f.lista}::int)
    AND (${f.tipo}::text IS NULL OR cl."tipo"::text = ${f.tipo}::text)`;
}

/** Si los datos del tablero se usan con nombre (ADR-044 punto 1, `@interoffice/shared`). */
export interface ReglaSeguimiento {
  /** El usuario asumió el riesgo legal: todos van con nombre. */
  riesgoAsumido: boolean;
  /** Versiones de la autorización que cubren el seguimiento comercial. */
  versiones: readonly string[];
}

/**
 * El cliente `cl` puede salir con nombre en el tablero: con el riesgo asumido, todos; si no, solo
 * quien aceptó una versión de la autorización que cubre el seguimiento comercial.
 */
export function conSeguimiento(regla: ReglaSeguimiento): Prisma.Sql {
  return Prisma.sql`(${regla.riesgoAsumido}::boolean
    OR cl."seguimientoVersion" = ANY(${[...regla.versiones]}::text[]))`;
}

/**
 * El hecho guardado en `columna` es de cuando el cliente `cl` ya tenía el seguimiento: lo de
 * antes de aceptarlo no sale con su nombre (ADR-045). Con el riesgo asumido, todo.
 */
export function desdeSeguimiento(regla: ReglaSeguimiento, columna: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(${regla.riesgoAsumido}::boolean OR ${columna} >= cl."seguimientoAt")`;
}

/** La hora local de Colombia de una columna guardada en UTC. */
export function enColombia(columna: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`((${columna} AT TIME ZONE 'UTC') AT TIME ZONE 'America/Bogota')`;
}

/**
 * Cotizaciones del periodo con los filtros, sin las de las evaluaciones: `cot(id, subtotal,
 * "conversationId", "clientId", "createdAt")`. Va en un `WITH`.
 */
export function cotizacionesDel(r: Instantes, f: FiltroTablero): Prisma.Sql {
  return Prisma.sql`cot AS (
    SELECT q.id, q.subtotal, q."conversationId", q."clientId", q."createdAt"
    FROM "Quote" q
    LEFT JOIN "ClientSession" s ON s.id = q."sessionId"
    LEFT JOIN "Client" cl ON cl.id = q."clientId"
    WHERE q."createdAt" >= ${r.inicio} AND q."createdAt" < ${r.fin}
      AND ${NO_EVALUACION}
      AND ${porListaYTipo(f, Prisma.sql`q."priceListNumero"`)}
  )`;
}

/**
 * Conversaciones del periodo en las que el cliente escribió algo, con los filtros y sin las de
 * las evaluaciones: `conv(id)`. Va en un `WITH`.
 */
export function conversacionesDel(r: Instantes, f: FiltroTablero): Prisma.Sql {
  return Prisma.sql`conv AS (
    SELECT c.id
    FROM "Conversation" c
    LEFT JOIN "ClientSession" s ON s.id = c."clientSessionId"
    LEFT JOIN "Client" cl ON cl.id = s."clientId"
    WHERE c."createdAt" >= ${r.inicio} AND c."createdAt" < ${r.fin}
      AND ${NO_EVALUACION}
      AND ${porListaYTipo(f, Prisma.sql`c."priceListNumero"`)}
      AND EXISTS (
        SELECT 1 FROM "Message" m WHERE m."conversationId" = c.id AND m."rol" = 'USUARIO'
      )
  )`;
}

/** Un `bigint`, `Decimal` o `null` de PostgreSQL como número. */
export function numero(valor: unknown): number {
  if (valor === null || valor === undefined) return 0;
  if (typeof valor === 'bigint') return Number(valor);
  if (typeof valor === 'number') return valor;
  if (typeof valor === 'object' && 'toNumber' in valor && typeof valor.toNumber === 'function') {
    return (valor as { toNumber(): number }).toNumber();
  }
  const n = Number(valor);
  return Number.isFinite(n) ? n : 0;
}
