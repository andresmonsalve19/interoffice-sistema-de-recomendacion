import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

export interface OpcionesCliente {
  /** Máximo de conexiones del pool (por defecto, 10). */
  maxConexiones?: number;
}

/**
 * Crea el cliente Prisma sobre `pg` (Prisma 7 usa adaptadores de driver).
 * La API y el worker deben pasar `DATABASE_URL`, el rol de la aplicación con solo DML.
 * La URL del rol dueño (`MIGRATION_DATABASE_URL`) es solo para el CLI y el seed.
 */
export function crearClientePrisma(urlConexion: string, opciones: OpcionesCliente = {}) {
  const adaptador = new PrismaPg({
    connectionString: urlConexion,
    max: opciones.maxConexiones ?? 10,
  });
  return new PrismaClient({ adapter: adaptador });
}

export type ClientePrisma = ReturnType<typeof crearClientePrisma>;
