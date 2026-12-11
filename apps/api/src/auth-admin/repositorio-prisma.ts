import { type ClientePrisma, Prisma } from '@interoffice/db';
import {
  HORAS_OLVIDO_INTENTOS,
  MAX_MINUTOS_BLOQUEO,
  MINUTOS_BLOQUEO,
  UMBRAL_BLOQUEO,
  type AdminGuardado,
  type EventoAuditoria,
  type NuevaSesion,
  type RepositorioAuthAdmin,
  type SesionGuardada,
  type TotpGuardado,
} from './repositorio.js';

/** El cliente o una transacción (las pruebas de integración corren en una que se deshace). */
export type ConsultasAuth = Pick<
  ClientePrisma,
  'adminUser' | 'adminSession' | 'auditLog' | '$queryRaw' | '$executeRaw'
>;

/**
 * Las columnas `timestamp(3)` de Prisma guardan UTC sin zona. En SQL crudo la fecha se pasa
 * como texto ISO y se convierte a UTC explícitamente: no depende de la zona de la sesión.
 */
const utc = (fecha: Date) => fecha.toISOString();

const CAMPOS_ADMIN = {
  id: true,
  email: true,
  nombre: true,
  rol: true,
  activo: true,
  passwordHash: true,
  totpActivadoAt: true,
  enrolarAntesDe: true,
} as const;

export class RepositorioAuthPrisma implements RepositorioAuthAdmin {
  constructor(private readonly bd: ConsultasAuth) {}

  buscarPorCorreo(correo: string): Promise<AdminGuardado | null> {
    return this.bd.adminUser.findUnique({ where: { email: correo }, select: CAMPOS_ADMIN });
  }

  buscarPorId(id: string): Promise<AdminGuardado | null> {
    return this.bd.adminUser.findUnique({ where: { id }, select: CAMPOS_ADMIN });
  }

  async reservarIntento(adminId: string, ahora: Date): Promise<number | null> {
    const t = Prisma.sql`(${utc(ahora)}::timestamptz AT TIME ZONE 'UTC')`;
    // El contador vigente: cero si el último intento fue hace más de 24 h. En el SET todas las
    // expresiones ven la fila de antes de la actualización.
    const previos = Prisma.sql`(CASE
      WHEN "ultimoIntentoAt" IS NULL
        OR "ultimoIntentoAt" > ${t} - make_interval(hours => ${HORAS_OLVIDO_INTENTOS}::int)
      THEN "failedAttempts" ELSE 0 END)`;
    const filas = await this.bd.$queryRaw<{ intentos: number }[]>`
      UPDATE "AdminUser"
      SET "failedAttempts" = ${previos} + 1,
          "lockedUntil" = CASE
            WHEN ${previos} + 1 >= ${UMBRAL_BLOQUEO}::int THEN
              ${t} + make_interval(mins => LEAST(
                ${MINUTOS_BLOQUEO}::int * power(2, LEAST(${previos} + 1 - ${UMBRAL_BLOQUEO}::int, 7)),
                ${MAX_MINUTOS_BLOQUEO}::int
              )::int)
            ELSE NULL
          END,
          "ultimoIntentoAt" = ${t},
          "updatedAt" = ${t}
      WHERE id = ${adminId}::uuid AND ("lockedUntil" IS NULL OR "lockedUntil" <= ${t})
      RETURNING "failedAttempts" AS intentos`;
    return filas[0]?.intentos ?? null;
  }

  async devolverIntento(adminId: string): Promise<void> {
    await this.bd.$executeRaw`
      UPDATE "AdminUser"
      SET "failedAttempts" = GREATEST("failedAttempts" - 1, 0), "lockedUntil" = NULL
      WHERE id = ${adminId}::uuid`;
  }

  async registrarEntrada(adminId: string, ahora: Date): Promise<void> {
    await this.bd.adminUser.update({
      where: { id: adminId },
      data: { failedAttempts: 0, lockedUntil: null, ultimoLoginAt: ahora },
    });
  }

  async crearSesion(sesion: NuevaSesion): Promise<void> {
    await this.bd.adminSession.create({ data: { ...sesion, createdAt: sesion.lastSeenAt } });
  }

  buscarSesion(tokenHash: string): Promise<SesionGuardada | null> {
    return this.bd.adminSession.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        adminId: true,
        lastSeenAt: true,
        expiresAt: true,
        mfaVerificadaAt: true,
        revokedAt: true,
        admin: { select: { activo: true, rol: true, nombre: true } },
      },
    });
  }

  async tocarSesion(id: string, ahora: Date): Promise<void> {
    await this.bd.adminSession.update({ where: { id }, data: { lastSeenAt: ahora } });
  }

  async revocarSesion(id: string, ahora: Date): Promise<boolean> {
    const { count } = await this.bd.adminSession.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: ahora },
    });
    return count === 1;
  }

  async revocarSesionesDe(adminId: string, ahora: Date): Promise<number> {
    const { count } = await this.bd.adminSession.updateMany({
      where: { adminId, revokedAt: null },
      data: { revokedAt: ahora },
    });
    return count;
  }

  async revocarPendientesDe(adminId: string, ahora: Date): Promise<number> {
    const { count } = await this.bd.adminSession.updateMany({
      where: { adminId, revokedAt: null, mfaVerificadaAt: null },
      data: { revokedAt: ahora },
    });
    return count;
  }

  async leerTotp(adminId: string): Promise<TotpGuardado | null> {
    const fila = await this.bd.adminUser.findUnique({
      where: { id: adminId },
      select: { totpSecretEnc: true, totpKeyVersion: true, totpActivadoAt: true },
    });
    if (!fila) return null;
    return {
      secretoEnc: fila.totpSecretEnc,
      version: fila.totpKeyVersion,
      activadoAt: fila.totpActivadoAt,
    };
  }

  async guardarTotpPendiente(adminId: string, secretoEnc: Buffer, version: number) {
    const { count } = await this.bd.adminUser.updateMany({
      where: { id: adminId, totpActivadoAt: null },
      data: {
        totpSecretEnc: new Uint8Array(secretoEnc),
        totpKeyVersion: version,
        totpUltimoPaso: null,
      },
    });
    return count === 1;
  }

  async activarTotp(
    adminId: string,
    secretoEnc: Uint8Array,
    paso: number,
    hashesCodigos: string[],
    ahora: Date,
  ): Promise<boolean> {
    const { count } = await this.bd.adminUser.updateMany({
      where: {
        id: adminId,
        totpActivadoAt: null,
        totpSecretEnc: { equals: new Uint8Array(secretoEnc) },
      },
      data: { totpActivadoAt: ahora, totpUltimoPaso: paso, recoveryCodesHash: hashesCodigos },
    });
    return count === 1;
  }

  async usarPasoTotp(adminId: string, paso: number): Promise<boolean> {
    const { count } = await this.bd.adminUser.updateMany({
      where: {
        id: adminId,
        OR: [{ totpUltimoPaso: null }, { totpUltimoPaso: { lt: paso } }],
      },
      data: { totpUltimoPaso: paso },
    });
    return count === 1;
  }

  async consumirCodigo(adminId: string, hash: string, ahora: Date): Promise<number | null> {
    const filas = await this.bd.$queryRaw<{ restantes: number }[]>`
      UPDATE "AdminUser"
      SET "recoveryCodesHash" = array_remove("recoveryCodesHash", ${hash}),
          "updatedAt" = (${utc(ahora)}::timestamptz AT TIME ZONE 'UTC')
      WHERE id = ${adminId}::uuid AND ${hash} = ANY("recoveryCodesHash")
      RETURNING cardinality("recoveryCodesHash")::int AS restantes`;
    return filas[0]?.restantes ?? null;
  }

  async auditar(evento: EventoAuditoria): Promise<void> {
    await this.bd.auditLog.create({
      data: {
        actorId: evento.actorId,
        accion: evento.accion,
        entidad: 'AdminUser',
        entidadId: evento.entidadId,
        ...(evento.despues ? { despues: evento.despues } : {}),
        ip: evento.ip,
      },
    });
  }
}
