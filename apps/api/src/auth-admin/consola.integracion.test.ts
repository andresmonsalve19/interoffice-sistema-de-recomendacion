import { crearClientePrisma } from '@interoffice/db';
import { afterAll, describe, expect, it } from 'vitest';
import { crearAdmin, type ConsultasConsola, restablecerAdmin } from './consola.js';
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
      const datos = { correo: 'nueva@ejemplo.co', nombre: 'Nueva', rol: 'SUPERADMIN' } as const;
      const ahora = new Date('2026-12-11T15:00:00.000Z');
      const { id, contrasena } = await crearAdmin(tx, datos, ahora);
      expect(contrasena).toMatch(/^[A-Za-z0-9_-]{24}$/);
      const fila = await tx.adminUser.findUniqueOrThrow({
        where: { id },
        omit: { passwordHash: false },
      });
      expect(fila).toMatchObject({ email: 'nueva@ejemplo.co', rol: 'SUPERADMIN', activo: true });
      expect(fila.totpActivadoAt).toBeNull();
      // 24 h para el primer ingreso (enrolar el TOTP).
      expect(fila.enrolarAntesDe).toEqual(new Date('2026-12-12T15:00:00.000Z'));
      expect(await verificarContrasena(fila.passwordHash, contrasena)).toBe(true);
      expect(
        await tx.auditLog.findFirstOrThrow({ where: { entidadId: id, accion: 'admin.creado' } }),
      ).toMatchObject({ actorId: null, despues: { rol: 'SUPERADMIN', origen: 'consola' } });

      await expect(crearAdmin(tx, datos)).rejects.toThrow('Ya existe una cuenta con ese correo.');
    });
  });

  it('restablecer cambia la contraseña, borra el TOTP, desbloquea y cierra las sesiones', async () => {
    await enTransaccion(async (tx) => {
      const { id, contrasena: anterior } = await crearAdmin(tx, {
        correo: 'perdio@ejemplo.co',
        nombre: 'Perdió el celular',
        rol: 'COMERCIAL',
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
});
