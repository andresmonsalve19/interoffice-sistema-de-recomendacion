import { crearClientePrisma } from '@interoffice/db';
import { afterAll, describe, expect, it } from 'vitest';
import {
  cerrarSesiones,
  crearAdmin,
  type ConsultasConsola,
  desbloquearAdmin,
  restablecerAdmin,
} from './consola.js';
import { verificarContrasena } from './contrasenas.js';

/** Igual que repositorio-prisma.integracion.test.ts: PRUEBAS_BD=1 y transacción que se deshace. */
const conBd = process.env['PRUEBAS_BD'] === '1' && !!process.env['DATABASE_URL'];

class Deshacer extends Error {}

describe.skipIf(!conBd)('cuentas del admin desde la consola (rol de la aplicación)', () => {
  const prisma = crearClientePrisma(process.env['DATABASE_URL'] ?? '', { maxConexiones: 1 });
  afterAll(() => prisma.$disconnect());

  async function enTransaccion(prueba: (tx: ConsultasConsola) => Promise<void>) {
    await expect(
      prisma.$transaction(
        async (tx) => {
          await prueba(tx);
          throw new Deshacer();
        },
        { timeout: 30_000 },
      ),
    ).rejects.toBeInstanceOf(Deshacer);
  }

  it('crea la cuenta con una contraseña al azar, sin TOTP, y lo audita', async () => {
    await enTransaccion(async (tx) => {
      const datos = { correo: 'nueva@ejemplo.co', nombre: 'Nueva' };
      const ahora = new Date('2026-12-11T15:00:00.000Z');
      const { id, contrasena } = await crearAdmin(tx, datos, ahora);
      expect(contrasena).toMatch(/^[A-Za-z0-9_-]{24}$/);
      const fila = await tx.adminUser.findUniqueOrThrow({
        where: { id },
        omit: { passwordHash: false },
      });
      expect(fila).toMatchObject({ email: 'nueva@ejemplo.co', activo: true });
      expect(fila.totpActivadoAt).toBeNull();
      // 24 h para el primer ingreso (enrolar el TOTP).
      expect(fila.enrolarAntesDe).toEqual(new Date('2026-12-12T15:00:00.000Z'));
      expect(await verificarContrasena(fila.passwordHash, contrasena)).toBe(true);
      expect(
        await tx.auditLog.findFirstOrThrow({ where: { entidadId: id, accion: 'admin.creado' } }),
      ).toMatchObject({ actorId: null, despues: { origen: 'consola' } });

      await expect(crearAdmin(tx, datos)).rejects.toThrow('Ya existe una cuenta con ese correo.');
    });
  });

  it('restablecer cambia la contraseña, borra el TOTP, desbloquea y cierra las sesiones', async () => {
    await enTransaccion(async (tx) => {
      const { id, contrasena: anterior } = await crearAdmin(tx, {
        correo: 'perdio@ejemplo.co',
        nombre: 'Perdió el celular',
      });
      await tx.adminUser.update({
        where: { id },
        data: {
          totpSecretEnc: new Uint8Array([1, 2, 3]),
          totpKeyVersion: 1,
          totpActivadoAt: new Date(),
          totpUltimoPaso: 10,
          recoveryCodesHash: ['a', 'b'],
          failedAttempts: 7,
          lockedUntil: new Date(Date.now() + 3_600_000),
        },
      });
      await tx.adminSession.create({
        data: {
          adminId: id,
          tokenHash: 'd'.repeat(64),
          expiresAt: new Date(Date.now() + 3_600_000),
          ip: '127.0.0.1',
          userAgent: 'prueba',
        },
      });

      const { contrasena, sesionesCerradas } = await restablecerAdmin(tx, 'perdio@ejemplo.co');
      expect(sesionesCerradas).toBe(1);
      const fila = await tx.adminUser.findUniqueOrThrow({
        where: { id },
        omit: { passwordHash: false, totpSecretEnc: false, recoveryCodesHash: false },
      });
      expect(fila).toMatchObject({
        totpSecretEnc: null,
        totpKeyVersion: null,
        totpActivadoAt: null,
        totpUltimoPaso: null,
        recoveryCodesHash: [],
        failedAttempts: 0,
        lockedUntil: null,
        ultimoIntentoAt: null,
      });
      expect(fila.enrolarAntesDe!.getTime()).toBeGreaterThan(Date.now());
      expect(await verificarContrasena(fila.passwordHash, contrasena)).toBe(true);
      expect(await verificarContrasena(fila.passwordHash, anterior)).toBe(false);

      await expect(restablecerAdmin(tx, 'nadie@ejemplo.co')).rejects.toThrow(
        'No existe una cuenta con ese correo.',
      );
    });
  });

  /** Una fila del limitador por clave; devuelve las claves que quedan después de `operacion`. */
  async function clavesQueQuedan(tx: ConsultasConsola, operacion: () => Promise<unknown>) {
    const claves = [
      'admin-fallo-cuenta:aaa',
      'admin-fallo-cuenta-ip:bbb',
      'admin-login-ip:ccc',
      'identificar-ip:ddd',
    ];
    await tx.rateLimitHit.createMany({ data: claves.map((clave) => ({ clave })) });
    await operacion();
    const filas = await tx.rateLimitHit.findMany({
      where: { clave: { in: claves } },
      select: { clave: true },
    });
    return filas.map((fila) => fila.clave).sort();
  }

  it('desbloquear borra los fallos del login y el bloqueo, sin tocar la contraseña ni el TOTP', async () => {
    await enTransaccion(async (tx) => {
      const { id, contrasena } = await crearAdmin(tx, {
        correo: 'atacada@ejemplo.co',
        nombre: 'Atacada',
      });
      const activado = new Date('2026-12-01T00:00:00.000Z');
      await tx.adminUser.update({
        where: { id },
        data: {
          totpSecretEnc: new Uint8Array([1, 2, 3]),
          totpKeyVersion: 1,
          totpActivadoAt: activado,
          failedAttempts: 6,
          lockedUntil: new Date(Date.now() + 3_600_000),
          ultimoIntentoAt: new Date(),
        },
      });

      let intentos = 0;
      const quedan = await clavesQueQuedan(tx, async () => {
        ({ intentosBorrados: intentos } = await desbloquearAdmin(tx, 'atacada@ejemplo.co'));
      });
      // Los de la conexión y los de la identificación del cliente no son de la cuenta.
      expect(quedan).toEqual(['admin-login-ip:ccc', 'identificar-ip:ddd']);
      expect(intentos).toBe(2);

      const fila = await tx.adminUser.findUniqueOrThrow({
        where: { id },
        omit: { passwordHash: false },
      });
      expect(fila).toMatchObject({
        failedAttempts: 0,
        lockedUntil: null,
        ultimoIntentoAt: null,
        totpActivadoAt: activado,
      });
      expect(await verificarContrasena(fila.passwordHash, contrasena)).toBe(true);
      expect(
        await tx.auditLog.findFirstOrThrow({
          where: { entidadId: id, accion: 'admin.desbloqueado' },
        }),
      ).toMatchObject({ actorId: null, despues: { origen: 'consola', intentosBorrados: 2 } });

      await expect(desbloquearAdmin(tx, 'nadie@ejemplo.co')).rejects.toThrow(
        'No existe una cuenta con ese correo.',
      );
    });
  });

  it('cierra las sesiones de un admin, o todas las del panel y de los clientes', async () => {
    await enTransaccion(async (tx) => {
      const ahora = new Date('2026-12-11T15:00:00.000Z');
      const { id: uno } = await crearAdmin(tx, { correo: 'uno@ejemplo.co', nombre: 'Uno' });
      const { id: dos } = await crearAdmin(tx, { correo: 'dos@ejemplo.co', nombre: 'Dos' });
      const sesion = (adminId: string, n: string) => ({
        adminId,
        tokenHash: n.repeat(64),
        expiresAt: new Date(Date.now() + 3_600_000),
        mfaVerificadaAt: new Date(),
        ip: '127.0.0.1',
        userAgent: 'vitest',
      });
      await tx.adminSession.createMany({
        data: [sesion(uno, 'a'), sesion(uno, 'b'), sesion(dos, 'c')],
      });
      const filaAntes = await tx.adminUser.findUniqueOrThrow({
        where: { id: uno },
        omit: { passwordHash: false },
      });

      expect(await cerrarSesiones(tx, { correo: 'uno@ejemplo.co' }, ahora)).toEqual({
        sesionesAdmin: 2,
        sesionesClientes: 0,
      });
      const abiertas = await tx.adminSession.findMany({
        where: { adminId: { in: [uno, dos] }, revokedAt: null },
        select: { adminId: true },
      });
      expect(abiertas).toEqual([{ adminId: dos }]);
      // La contraseña no cambia.
      const filaDespues = await tx.adminUser.findUniqueOrThrow({
        where: { id: uno },
        omit: { passwordHash: false },
      });
      expect(filaDespues.passwordHash).toBe(filaAntes.passwordHash);
      expect(
        await tx.auditLog.findFirstOrThrow({
          where: { entidadId: uno, accion: 'admin.sesiones_cerradas' },
        }),
      ).toMatchObject({ actorId: null, despues: { origen: 'consola', sesionesCerradas: 2 } });

      const resultado = await cerrarSesiones(tx, { todas: true }, ahora);
      expect(resultado.sesionesAdmin).toBeGreaterThanOrEqual(1);
      expect(await tx.adminSession.count({ where: { revokedAt: null } })).toBe(0);
      expect(await tx.clientSession.count({ where: { revokedAt: null } })).toBe(0);
      expect(
        await tx.auditLog.findFirstOrThrow({ where: { accion: 'sesiones.cerradas_todas' } }),
      ).toMatchObject({ actorId: null, entidad: 'Sesiones', despues: { origen: 'consola' } });

      await expect(cerrarSesiones(tx, { correo: 'nadie@ejemplo.co' })).rejects.toThrow(
        'No existe una cuenta con ese correo.',
      );
    });
  });

  it('restablecer también borra los fallos del login', async () => {
    await enTransaccion(async (tx) => {
      await crearAdmin(tx, { correo: 'olvido@ejemplo.co', nombre: 'Olvidó' });
      const quedan = await clavesQueQuedan(tx, () => restablecerAdmin(tx, 'olvido@ejemplo.co'));
      expect(quedan).toEqual(['admin-login-ip:ccc', 'identificar-ip:ddd']);
    });
  });
});
