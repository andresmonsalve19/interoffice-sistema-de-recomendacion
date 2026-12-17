import { type ClientePrisma, Prisma } from '@interoffice/db';
import {
  HORAS_OLVIDO_INTENTOS,
  MAX_MINUTOS_BLOQUEO,
  REGLA_BLOQUEO_ORIGINAL,
  type ReglaBloqueo,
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
  activo: true,
  passwordHash: true,
  totpActivadoAt: true,
  enrolarAntesDe: true,
  lockedUntil: true,
} as const;

export class RepositorioAuthPrisma implements RepositorioAuthAdmin {
  constructor(private readonly bd: ConsultasAuth) {}

  buscarPorCorreo(correo: string): Promise<AdminGuardado | null> {
    return this.bd.adminUser.findUnique({ where: { email: correo }, select: CAMPOS_ADMIN });
  }

  buscarPorId(id: string): Promise<AdminGuardado | null> {
    return this.bd.adminUser.findUnique({ where: { id }, select: CAMPOS_ADMIN });
  }

  async reservarIntento(
    adminId: string,
    ahora: Date,
    regla: ReglaBloqueo = REGLA_BLOQUEO_ORIGINAL,
  ): Promise<number | null> {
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
            WHEN ${previos} + 1 >= ${regla.umbral}::int THEN
              ${t} + make_interval(mins => LEAST(
                ${regla.minutos}::int * power(2, LEAST(${previos} + 1 - ${regla.umbral}::int, 7)),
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

  async limpiarIntentos(adminId: string): Promise<void> {
    await this.bd.adminUser.update({
      where: { id: adminId },
      data: { failedAttempts: 0, lockedUntil: null },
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
        reauthAt: true,
        revokedAt: true,
        admin: { select: { activo: true, nombre: true, email: true } },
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

  listarSesionesAbiertas(adminId: string, ahora: Date, inactivaDesde: Date) {
    return this.bd.adminSession.findMany({
      where: {
        adminId,
        revokedAt: null,
        expiresAt: { gt: ahora },
        lastSeenAt: { gt: inactivaDesde },
      },
      select: {
        id: true,
        createdAt: true,
        mfaVerificadaAt: true,
        lastSeenAt: true,
        expiresAt: true,
        ip: true,
        userAgent: true,
      },
      orderBy: { lastSeenAt: 'desc' },
      take: 50,
    });
  }

  async revocarSesionDe(adminId: string, id: string, ahora: Date): Promise<boolean> {
    const { count } = await this.bd.adminSession.updateMany({
      where: { id, adminId, revokedAt: null },
      data: { revokedAt: ahora },
    });
    return count === 1;
  }

  async revocarPendientesDe(adminId: string, ahora: Date): Promise<number> {
    const { count } = await this.bd.adminSession.updateMany({
      where: { adminId, revokedAt: null, mfaVerificadaAt: null },
      data: { revokedAt: ahora },
    });
    return count;
  }

  async rotarConReautenticacion(
    sesionId: string,
    nuevoTokenHash: string,
    ahora: Date,
    contexto: { ip: string; userAgent: string },
  ): Promise<boolean> {
    const t = Prisma.sql`(${utc(ahora)}::timestamptz AT TIME ZONE 'UTC')`;
    // gen_random_uuid() da un UUID v4, no el v7 del esquema: PostgreSQL 16 no tiene uuidv7().
    // Nada ordena las sesiones por id, así que no importa.
    const filas = await this.bd.$queryRaw<{ id: string }[]>`
      WITH vieja AS (
        UPDATE "AdminSession"
        SET "revokedAt" = ${t}
        WHERE id = ${sesionId}::uuid AND "revokedAt" IS NULL AND "expiresAt" > ${t}
          AND "mfaVerificadaAt" IS NOT NULL
        RETURNING "adminId", "createdAt", "expiresAt", "mfaVerificadaAt"
      )
      INSERT INTO "AdminSession"
        (id, "adminId", "tokenHash", "createdAt", "lastSeenAt", "expiresAt", "mfaVerificadaAt",
         "reauthAt", ip, "userAgent")
      SELECT gen_random_uuid(), "adminId", ${nuevoTokenHash}, "createdAt", ${t}, "expiresAt",
        "mfaVerificadaAt", ${t}, ${contexto.ip}, ${contexto.userAgent}
      FROM vieja
      RETURNING id`;
    return filas.length === 1;
  }

  /**
   * La sesión que pide un cambio de credenciales, bloqueada para el resto de la sentencia
   * (`FOR UPDATE`: si otra solicitud la revoca a la vez, se vuelve a evaluar) y con su
   * reautenticación vigente, que se gasta en la misma sentencia.
   */
  private sesionReautenticada(
    adminId: string,
    sesion: string,
    t: Prisma.Sql,
    reautenticadaDesde: Date,
  ) {
    return Prisma.sql`
      bloqueada AS (
        SELECT id FROM "AdminSession"
        WHERE id = ${sesion}::uuid AND "adminId" = ${adminId}::uuid AND "revokedAt" IS NULL
          AND "expiresAt" > ${t}
          AND "reauthAt" > (${utc(reautenticadaDesde)}::timestamptz AT TIME ZONE 'UTC')
        FOR UPDATE
      ), gastada AS (
        UPDATE "AdminSession" SET "reauthAt" = NULL
        WHERE id IN (SELECT id FROM bloqueada)
        RETURNING id
      )`;
  }

  async cambiarContrasena(
    adminId: string,
    passwordHash: string,
    sesion: string,
    ahora: Date,
    reautenticadaDesde: Date,
  ): Promise<number | null> {
    const t = Prisma.sql`(${utc(ahora)}::timestamptz AT TIME ZONE 'UTC')`;
    // Una sola sentencia: no queda la contraseña cambiada con las otras sesiones abiertas, ni
    // se cambia desde una sesión que otra solicitud acaba de cerrar (revisión de la 3.3).
    const filas = await this.bd.$queryRaw<{ cerradas: number }[]>`
      WITH ${this.sesionReautenticada(adminId, sesion, t, reautenticadaDesde)}, cuenta AS (
        UPDATE "AdminUser"
        SET "passwordHash" = ${passwordHash}, "updatedAt" = ${t}
        WHERE id = ${adminId}::uuid AND activo AND EXISTS (SELECT 1 FROM gastada)
        RETURNING id
      ), cerradas AS (
        UPDATE "AdminSession"
        SET "revokedAt" = ${t}
        WHERE "adminId" IN (SELECT id FROM cuenta)
          AND id <> ${sesion}::uuid
          AND "revokedAt" IS NULL
        RETURNING 1
      )
      SELECT (SELECT count(*) FROM cerradas)::int AS cerradas FROM cuenta`;
    return filas[0]?.cerradas ?? null;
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
    passwordHash: string,
    ahora: Date,
  ): Promise<boolean> {
    const { count } = await this.bd.adminUser.updateMany({
      where: {
        id: adminId,
        totpActivadoAt: null,
        totpSecretEnc: { equals: new Uint8Array(secretoEnc) },
      },
      data: {
        totpActivadoAt: ahora,
        totpUltimoPaso: paso,
        recoveryCodesHash: hashesCodigos,
        passwordHash,
      },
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

  async reemplazarCodigos(
    adminId: string,
    hashes: string[],
    sesion: string,
    ahora: Date,
    reautenticadaDesde: Date,
  ): Promise<boolean> {
    const t = Prisma.sql`(${utc(ahora)}::timestamptz AT TIME ZONE 'UTC')`;
    const filas = await this.bd.$queryRaw<{ id: string }[]>`
      WITH ${this.sesionReautenticada(adminId, sesion, t, reautenticadaDesde)}
      UPDATE "AdminUser"
      SET "recoveryCodesHash" = ${hashes}::text[], "updatedAt" = ${t}
      WHERE id = ${adminId}::uuid AND "totpActivadoAt" IS NOT NULL
        AND EXISTS (SELECT 1 FROM gastada)
      RETURNING id`;
    return filas.length === 1;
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
