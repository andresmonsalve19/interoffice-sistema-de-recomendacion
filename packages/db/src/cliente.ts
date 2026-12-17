import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

export interface OpcionesCliente {
  /** Máximo de conexiones del pool (por defecto, 10). */
  maxConexiones?: number;
}

/**
 * Columnas con secretos que NINGUNA consulta devuelve por defecto. Así un `findUnique` sin
 * `select` que termine en una respuesta HTTP o en un log no filtra hashes ni claves cifradas.
 * Solo los servicios de autenticación y el gateway de IA las piden, de forma explícita:
 * `prisma.adminUser.findUnique({ where, omit: { passwordHash: false } })`.
 * Ojo: `omit` NO aplica a `$queryRaw`; en SQL crudo, listar las columnas explícitamente.
 */
export const COLUMNAS_SECRETAS = {
  adminUser: {
    passwordHash: true,
    totpSecretEnc: true,
    recoveryCodesHash: true,
    totpNuevoEnc: true,
    correoNuevoCodigo: true,
  },
  adminSession: { tokenHash: true },
  client: { contrasenaHash: true },
  clientSession: { tokenHash: true },
  clientPasswordReset: { tokenHash: true },
  otpCode: { codeHash: true },
  aIProviderConfig: { apiKeyEnc: true },
} as const;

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
  return new PrismaClient({ adapter: adaptador, omit: COLUMNAS_SECRETAS });
}

export type ClientePrisma = ReturnType<typeof crearClientePrisma>;
