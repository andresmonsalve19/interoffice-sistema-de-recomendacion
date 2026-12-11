import { randomBytes } from 'node:crypto';
import type { ClientePrisma, RolAdmin } from '@interoffice/db';
import { hashContrasena } from './contrasenas.js';
import { HORAS_PARA_ENROLAR } from './repositorio.js';

/**
 * Operaciones de consola sobre cuentas del admin (las usa cli.ts). Son el camino para crear el
 * primer superadmin (context/12 C6) y para recuperar una cuenta si la persona perdió el
 * celular y los códigos de recuperación. Quien corre la consola ya tiene acceso al servidor.
 */
export type ConsultasConsola = Pick<ClientePrisma, 'adminUser' | 'adminSession' | 'auditLog'>;

/** 144 bits al azar: se muestra una sola vez para guardarla en un gestor de contraseñas. */
export function nuevaContrasena(): string {
  return randomBytes(18).toString('base64url');
}

export class ErrorDeConsola extends Error {}

/** La persona tiene 24 h para entrar y enrolar el TOTP; después hay que restablecer. */
const plazoParaEnrolar = (ahora: Date) =>
  new Date(ahora.getTime() + HORAS_PARA_ENROLAR * 3_600_000);

export async function crearAdmin(
  bd: ConsultasConsola,
  datos: { correo: string; nombre: string; rol: RolAdmin },
  ahora = new Date(),
): Promise<{ id: string; contrasena: string }> {
  const contrasena = nuevaContrasena();
  const existente = await bd.adminUser.findUnique({
    where: { email: datos.correo },
    select: { id: true },
  });
  if (existente) throw new ErrorDeConsola('Ya existe una cuenta con ese correo.');
  const admin = await bd.adminUser.create({
    data: {
      email: datos.correo,
      nombre: datos.nombre,
      rol: datos.rol,
      passwordHash: await hashContrasena(contrasena),
      enrolarAntesDe: plazoParaEnrolar(ahora),
    },
    select: { id: true },
  });
  await bd.auditLog.create({
    data: {
      actorId: null,
      accion: 'admin.creado',
      entidad: 'AdminUser',
      entidadId: admin.id,
      despues: { rol: datos.rol, origen: 'consola' },
    },
  });
  return { id: admin.id, contrasena };
}

/**
 * Contraseña nueva, TOTP y códigos borrados (se vuelven a enrolar en el próximo ingreso,
 * dentro de 24 h), cuenta desbloqueada y todas sus sesiones cerradas.
 */
export async function restablecerAdmin(
  bd: ConsultasConsola,
  correo: string,
  ahora = new Date(),
): Promise<{ id: string; contrasena: string; sesionesCerradas: number }> {
  const contrasena = nuevaContrasena();
  const admin = await bd.adminUser.findUnique({ where: { email: correo }, select: { id: true } });
  if (!admin) throw new ErrorDeConsola('No existe una cuenta con ese correo.');
  await bd.adminUser.update({
    where: { id: admin.id },
    data: {
      passwordHash: await hashContrasena(contrasena),
      totpSecretEnc: null,
      totpKeyVersion: null,
      totpActivadoAt: null,
      totpUltimoPaso: null,
      recoveryCodesHash: [],
      failedAttempts: 0,
      lockedUntil: null,
      ultimoIntentoAt: null,
      enrolarAntesDe: plazoParaEnrolar(ahora),
    },
  });
  const { count } = await bd.adminSession.updateMany({
    where: { adminId: admin.id, revokedAt: null },
    data: { revokedAt: ahora },
  });
  await bd.auditLog.create({
    data: {
      actorId: null,
      accion: 'admin.restablecido',
      entidad: 'AdminUser',
      entidadId: admin.id,
      despues: { origen: 'consola', sesionesCerradas: count },
    },
  });
  return { id: admin.id, contrasena, sesionesCerradas: count };
}
