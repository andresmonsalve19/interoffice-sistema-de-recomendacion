import { randomUUID } from 'node:crypto';
import {
  HORAS_OLVIDO_INTENTOS,
  minutosDeBloqueo,
  type AdminGuardado,
  type EventoAuditoria,
  type NuevaSesion,
  type ReglaBloqueo,
  type RepositorioAuthAdmin,
  type SesionGuardada,
  type TotpGuardado,
} from './repositorio.js';

/** Fila de admin en memoria, con lo mismo que la tabla. */
export interface AdminEnMemoria extends AdminGuardado {
  totpSecretEnc: Uint8Array | null;
  totpKeyVersion: number | null;
  totpUltimoPaso: number | null;
  recoveryCodesHash: string[];
  failedAttempts: number;
  lockedUntil: Date | null;
  ultimoIntentoAt: Date | null;
  ultimoLoginAt: Date | null;
}

interface SesionEnMemoria extends NuevaSesion {
  id: string;
  createdAt: Date;
  reauthAt: Date | null;
  revokedAt: Date | null;
}

/**
 * Doble del repositorio para las pruebas de HTTP: misma semántica que el SQL de
 * `RepositorioAuthPrisma` (que se prueba contra PostgreSQL en la integración).
 */
export class RepositorioAuthMemoria implements RepositorioAuthAdmin {
  readonly admins = new Map<string, AdminEnMemoria>();
  readonly sesiones = new Map<string, SesionEnMemoria>();
  readonly auditoria: EventoAuditoria[] = [];

  agregarAdmin(datos: {
    email: string;
    passwordHash: string;
    enrolarAntesDe: Date | null;
    nombre?: string;
  }) {
    const admin: AdminEnMemoria = {
      id: randomUUID(),
      email: datos.email,
      nombre: datos.nombre ?? 'Admin de prueba',
      activo: true,
      passwordHash: datos.passwordHash,
      totpActivadoAt: null,
      enrolarAntesDe: datos.enrolarAntesDe,
      totpSecretEnc: null,
      totpKeyVersion: null,
      totpUltimoPaso: null,
      recoveryCodesHash: [],
      failedAttempts: 0,
      lockedUntil: null,
      ultimoIntentoAt: null,
      ultimoLoginAt: null,
    };
    this.admins.set(admin.id, admin);
    return admin;
  }

  private admin(id: string) {
    const admin = this.admins.get(id);
    if (!admin) throw new Error('Admin inexistente en la prueba');
    return admin;
  }

  buscarPorCorreo(correo: string) {
    const admin = [...this.admins.values()].find((a) => a.email === correo);
    return Promise.resolve(admin ? { ...admin } : null);
  }

  buscarPorId(id: string) {
    const admin = this.admins.get(id);
    return Promise.resolve(admin ? { ...admin } : null);
  }

  reservarIntento(adminId: string, ahora: Date, regla?: ReglaBloqueo) {
    const admin = this.admin(adminId);
    if (admin.lockedUntil && admin.lockedUntil > ahora) return Promise.resolve(null);
    const olvido = ahora.getTime() - HORAS_OLVIDO_INTENTOS * 3_600_000;
    if (admin.ultimoIntentoAt && admin.ultimoIntentoAt.getTime() <= olvido) {
      admin.failedAttempts = 0;
    }
    admin.failedAttempts += 1;
    admin.ultimoIntentoAt = ahora;
    const minutos = minutosDeBloqueo(admin.failedAttempts, regla);
    admin.lockedUntil = minutos ? new Date(ahora.getTime() + minutos * 60_000) : null;
    return Promise.resolve(admin.failedAttempts);
  }

  devolverIntento(adminId: string) {
    const admin = this.admin(adminId);
    admin.failedAttempts = Math.max(admin.failedAttempts - 1, 0);
    admin.lockedUntil = null;
    return Promise.resolve();
  }

  registrarEntrada(adminId: string, ahora: Date) {
    Object.assign(this.admin(adminId), {
      failedAttempts: 0,
      lockedUntil: null,
      ultimoLoginAt: ahora,
    });
    return Promise.resolve();
  }

  limpiarIntentos(adminId: string) {
    Object.assign(this.admin(adminId), { failedAttempts: 0, lockedUntil: null });
    return Promise.resolve();
  }

  crearSesion(sesion: NuevaSesion) {
    const id = randomUUID();
    this.sesiones.set(id, {
      ...sesion,
      id,
      createdAt: sesion.lastSeenAt,
      reauthAt: null,
      revokedAt: null,
    });
    return Promise.resolve();
  }

  buscarSesion(tokenHash: string): Promise<SesionGuardada | null> {
    const sesion = [...this.sesiones.values()].find((s) => s.tokenHash === tokenHash);
    if (!sesion) return Promise.resolve(null);
    const { activo, nombre, email } = this.admin(sesion.adminId);
    return Promise.resolve({
      id: sesion.id,
      adminId: sesion.adminId,
      lastSeenAt: sesion.lastSeenAt,
      expiresAt: sesion.expiresAt,
      mfaVerificadaAt: sesion.mfaVerificadaAt,
      reauthAt: sesion.reauthAt,
      revokedAt: sesion.revokedAt,
      admin: { activo, nombre, email },
    });
  }

  tocarSesion(id: string, ahora: Date) {
    const sesion = this.sesiones.get(id);
    if (sesion) sesion.lastSeenAt = ahora;
    return Promise.resolve();
  }

  revocarSesion(id: string, ahora: Date) {
    const sesion = this.sesiones.get(id);
    if (!sesion || sesion.revokedAt) return Promise.resolve(false);
    sesion.revokedAt = ahora;
    return Promise.resolve(true);
  }

  revocarSesionesDe(adminId: string, ahora: Date) {
    let cerradas = 0;
    for (const sesion of this.sesiones.values()) {
      if (sesion.adminId === adminId && !sesion.revokedAt) {
        sesion.revokedAt = ahora;
        cerradas++;
      }
    }
    return Promise.resolve(cerradas);
  }

  listarSesionesAbiertas(adminId: string, ahora: Date, inactivaDesde: Date) {
    const abiertas = [...this.sesiones.values()]
      .filter(
        (s) =>
          s.adminId === adminId &&
          !s.revokedAt &&
          s.expiresAt > ahora &&
          s.lastSeenAt > inactivaDesde,
      )
      .sort((a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime())
      .slice(0, 50)
      .map(({ id, createdAt, mfaVerificadaAt, lastSeenAt, expiresAt, ip, userAgent }) => ({
        id,
        createdAt,
        mfaVerificadaAt,
        lastSeenAt,
        expiresAt,
        ip,
        userAgent,
      }));
    return Promise.resolve(abiertas);
  }

  revocarSesionDe(adminId: string, id: string, ahora: Date) {
    const sesion = this.sesiones.get(id);
    if (!sesion || sesion.adminId !== adminId || sesion.revokedAt) return Promise.resolve(false);
    sesion.revokedAt = ahora;
    return Promise.resolve(true);
  }

  revocarPendientesDe(adminId: string, ahora: Date) {
    let cerradas = 0;
    for (const sesion of this.sesiones.values()) {
      if (sesion.adminId === adminId && !sesion.revokedAt && !sesion.mfaVerificadaAt) {
        sesion.revokedAt = ahora;
        cerradas++;
      }
    }
    return Promise.resolve(cerradas);
  }

  rotarConReautenticacion(
    sesionId: string,
    nuevoTokenHash: string,
    ahora: Date,
    contexto: { ip: string; userAgent: string },
  ) {
    const vieja = this.sesiones.get(sesionId);
    if (!vieja || vieja.revokedAt || vieja.expiresAt <= ahora || !vieja.mfaVerificadaAt) {
      return Promise.resolve(false);
    }
    vieja.revokedAt = ahora;
    const id = randomUUID();
    this.sesiones.set(id, {
      id,
      adminId: vieja.adminId,
      tokenHash: nuevoTokenHash,
      createdAt: vieja.createdAt,
      lastSeenAt: ahora,
      expiresAt: vieja.expiresAt,
      mfaVerificadaAt: vieja.mfaVerificadaAt,
      reauthAt: ahora,
      revokedAt: null,
      ...contexto,
    });
    return Promise.resolve(true);
  }

  /** Igual que el CTE `sesionReautenticada` de Prisma: comprueba y gasta la reautenticación. */
  private gastarReautenticacion(
    adminId: string,
    sesionId: string,
    ahora: Date,
    desde: Date,
  ): boolean {
    const sesion = this.sesiones.get(sesionId);
    if (
      !sesion ||
      sesion.adminId !== adminId ||
      sesion.revokedAt ||
      sesion.expiresAt <= ahora ||
      !sesion.reauthAt ||
      sesion.reauthAt <= desde
    ) {
      return false;
    }
    sesion.reauthAt = null;
    return true;
  }

  cambiarContrasena(
    adminId: string,
    passwordHash: string,
    sesionId: string,
    ahora: Date,
    reautenticadaDesde: Date,
  ) {
    const admin = this.admins.get(adminId);
    if (
      !admin?.activo ||
      !this.gastarReautenticacion(adminId, sesionId, ahora, reautenticadaDesde)
    ) {
      return Promise.resolve(null);
    }
    admin.passwordHash = passwordHash;
    let cerradas = 0;
    for (const sesion of this.sesiones.values()) {
      if (sesion.adminId === adminId && sesion.id !== sesionId && !sesion.revokedAt) {
        sesion.revokedAt = ahora;
        cerradas++;
      }
    }
    return Promise.resolve(cerradas);
  }

  leerTotp(adminId: string): Promise<TotpGuardado | null> {
    const admin = this.admins.get(adminId);
    if (!admin) return Promise.resolve(null);
    return Promise.resolve({
      secretoEnc: admin.totpSecretEnc,
      version: admin.totpKeyVersion,
      activadoAt: admin.totpActivadoAt,
    });
  }

  guardarTotpPendiente(adminId: string, secretoEnc: Buffer, version: number) {
    const admin = this.admin(adminId);
    if (admin.totpActivadoAt) return Promise.resolve(false);
    Object.assign(admin, {
      totpSecretEnc: new Uint8Array(secretoEnc),
      totpKeyVersion: version,
      totpUltimoPaso: null,
    });
    return Promise.resolve(true);
  }

  activarTotp(
    adminId: string,
    secretoEnc: Uint8Array,
    paso: number,
    hashesCodigos: string[],
    passwordHash: string,
    ahora: Date,
  ) {
    const admin = this.admin(adminId);
    const mismo =
      admin.totpSecretEnc !== null && Buffer.from(admin.totpSecretEnc).equals(secretoEnc);
    if (admin.totpActivadoAt || !mismo) return Promise.resolve(false);
    Object.assign(admin, {
      totpActivadoAt: ahora,
      totpUltimoPaso: paso,
      recoveryCodesHash: [...hashesCodigos],
      passwordHash,
    });
    return Promise.resolve(true);
  }

  usarPasoTotp(adminId: string, paso: number) {
    const admin = this.admin(adminId);
    if (admin.totpUltimoPaso !== null && admin.totpUltimoPaso >= paso) {
      return Promise.resolve(false);
    }
    admin.totpUltimoPaso = paso;
    return Promise.resolve(true);
  }

  consumirCodigo(adminId: string, hash: string) {
    const admin = this.admin(adminId);
    if (!admin.recoveryCodesHash.includes(hash)) return Promise.resolve(null);
    admin.recoveryCodesHash = admin.recoveryCodesHash.filter((h) => h !== hash);
    return Promise.resolve(admin.recoveryCodesHash.length);
  }

  reemplazarCodigos(
    adminId: string,
    hashes: string[],
    sesionId: string,
    ahora: Date,
    reautenticadaDesde: Date,
  ) {
    const admin = this.admin(adminId);
    if (
      !admin.totpActivadoAt ||
      !this.gastarReautenticacion(adminId, sesionId, ahora, reautenticadaDesde)
    ) {
      return Promise.resolve(false);
    }
    admin.recoveryCodesHash = [...hashes];
    return Promise.resolve(true);
  }

  auditar(evento: EventoAuditoria) {
    this.auditoria.push(evento);
    return Promise.resolve();
  }
}
