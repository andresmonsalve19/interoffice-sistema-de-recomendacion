import { crearClientePrisma } from '@interoffice/db';
import { afterAll, describe, expect, it } from 'vitest';
import { type ConsultasAuth, RepositorioAuthPrisma } from './repositorio-prisma.js';

/**
 * El SQL de la autenticación contra PostgreSQL real con el rol de la aplicación (job de
 * integración de CI): PRUEBAS_BD=1 y DATABASE_URL. Cada prueba corre en una transacción que se
 * deshace, así que no deja admins ni auditoría (que es de solo inserción) en la base.
 */
const conBd = process.env['PRUEBAS_BD'] === '1' && !!process.env['DATABASE_URL'];

class Deshacer extends Error {}

const AHORA = new Date('2026-12-11T15:00:00.000Z');
const minutos = (n: number) => new Date(AHORA.getTime() + n * 60_000);

describe.skipIf(!conBd)('RepositorioAuthPrisma contra la BD (rol de la aplicación)', () => {
  const prisma = crearClientePrisma(process.env['DATABASE_URL'] ?? '', { maxConexiones: 1 });
  afterAll(() => prisma.$disconnect());

  async function enTransaccion(
    prueba: (
      repositorio: RepositorioAuthPrisma,
      tx: ConsultasAuth,
      adminId: string,
    ) => Promise<void>,
  ) {
    await expect(
      prisma.$transaction(async (tx) => {
        // Otra zona horaria a propósito: las fechas deben guardarse y compararse en UTC.
        await tx.$executeRaw`SET LOCAL TimeZone = 'America/Bogota'`;
        const admin = await tx.adminUser.create({
          data: {
            email: 'prueba-integracion@ejemplo.co',
            nombre: 'Prueba',
            rol: 'LECTOR',
            passwordHash: 'x',
          },
          select: { id: true },
        });
        await prueba(new RepositorioAuthPrisma(tx), tx, admin.id);
        throw new Deshacer();
      }),
    ).rejects.toBeInstanceOf(Deshacer);
  }

  const estado = (tx: ConsultasAuth, id: string) =>
    tx.adminUser.findUniqueOrThrow({
      where: { id },
      select: { failedAttempts: true, lockedUntil: true },
    });

  it('reserva intentos, bloquea en el quinto y duplica el bloqueo después', async () => {
    await enTransaccion(async (repositorio, tx, id) => {
      for (let n = 1; n <= 4; n++) expect(await repositorio.reservarIntento(id, AHORA)).toBe(n);
      expect(await estado(tx, id)).toEqual({ failedAttempts: 4, lockedUntil: null });

      expect(await repositorio.reservarIntento(id, AHORA)).toBe(5);
      expect((await estado(tx, id)).lockedUntil).toEqual(minutos(15));
      // Bloqueada: no se cuenta ni se reserva.
      expect(await repositorio.reservarIntento(id, minutos(14))).toBeNull();
      expect((await estado(tx, id)).failedAttempts).toBe(5);

      expect(await repositorio.reservarIntento(id, minutos(15))).toBe(6);
      expect((await estado(tx, id)).lockedUntil).toEqual(minutos(15 + 30));
    });
  });

  it('el bloqueo llega a 24 h como máximo', async () => {
    await enTransaccion(async (repositorio, tx, id) => {
      await tx.adminUser.update({ where: { id }, data: { failedAttempts: 40 } });
      expect(await repositorio.reservarIntento(id, AHORA)).toBe(41);
      expect((await estado(tx, id)).lockedUntil).toEqual(minutos(24 * 60));
    });
  });

  it('devolver descuenta el intento y quita el bloqueo; la entrada pone todo en cero', async () => {
    await enTransaccion(async (repositorio, tx, id) => {
      for (let n = 1; n <= 5; n++) await repositorio.reservarIntento(id, AHORA);
      await repositorio.devolverIntento(id);
      expect(await estado(tx, id)).toEqual({ failedAttempts: 4, lockedUntil: null });
      await repositorio.registrarEntrada(id, AHORA);
      expect(await estado(tx, id)).toEqual({ failedAttempts: 0, lockedUntil: null });
    });
  });

  it('un paso TOTP no se usa dos veces ni se aceptan pasos anteriores', async () => {
    await enTransaccion(async (repositorio, _tx, id) => {
      expect(await repositorio.usarPasoTotp(id, 100)).toBe(true);
      expect(await repositorio.usarPasoTotp(id, 100)).toBe(false);
      expect(await repositorio.usarPasoTotp(id, 99)).toBe(false);
      expect(await repositorio.usarPasoTotp(id, 101)).toBe(true);
    });
  });

  it('enrola y activa el TOTP solo con el mismo secreto, una vez, y consume códigos', async () => {
    await enTransaccion(async (repositorio, _tx, id) => {
      const secreto = Buffer.from('secreto-cifrado-1');
      expect(await repositorio.guardarTotpPendiente(id, secreto, 1)).toBe(true);
      expect(await repositorio.leerTotp(id)).toEqual({
        secretoEnc: new Uint8Array(secreto),
        version: 1,
        activadoAt: null,
      });
      // Otra solicitud cambió el secreto: no se activa el que la persona no tiene.
      expect(await repositorio.activarTotp(id, Buffer.from('otro'), 10, ['a', 'b'], AHORA)).toBe(
        false,
      );
      expect(await repositorio.activarTotp(id, secreto, 10, ['a', 'b'], AHORA)).toBe(true);
      expect(await repositorio.activarTotp(id, secreto, 11, ['c'], AHORA)).toBe(false);
      expect(await repositorio.guardarTotpPendiente(id, Buffer.from('nuevo'), 1)).toBe(false);
      // El paso de la activación ya cuenta como usado.
      expect(await repositorio.usarPasoTotp(id, 10)).toBe(false);

      expect(await repositorio.consumirCodigo(id, 'a', AHORA)).toBe(1);
      expect(await repositorio.consumirCodigo(id, 'a', AHORA)).toBeNull();
      expect(await repositorio.consumirCodigo(id, 'z', AHORA)).toBeNull();
      expect(await repositorio.consumirCodigo(id, 'b', AHORA)).toBe(0);
    });
  });

  it('crea, busca y revoca sesiones (cada una se revoca una sola vez)', async () => {
    await enTransaccion(async (repositorio, _tx, id) => {
      const base = { adminId: id, lastSeenAt: AHORA, ip: '127.0.0.1', userAgent: 'prueba' };
      await repositorio.crearSesion({
        ...base,
        tokenHash: 'a'.repeat(64),
        expiresAt: minutos(10),
        mfaVerificadaAt: null,
      });
      await repositorio.crearSesion({
        ...base,
        tokenHash: 'b'.repeat(64),
        expiresAt: minutos(480),
        mfaVerificadaAt: AHORA,
      });
      const sesion = await repositorio.buscarSesion('a'.repeat(64));
      expect(sesion).toMatchObject({
        adminId: id,
        lastSeenAt: AHORA,
        expiresAt: minutos(10),
        mfaVerificadaAt: null,
        revokedAt: null,
        admin: { activo: true, rol: 'LECTOR', nombre: 'Prueba' },
      });
      expect(await repositorio.buscarSesion('c'.repeat(64))).toBeNull();

      await repositorio.tocarSesion(sesion!.id, minutos(5));
      expect((await repositorio.buscarSesion('a'.repeat(64)))!.lastSeenAt).toEqual(minutos(5));

      expect(await repositorio.revocarSesion(sesion!.id, AHORA)).toBe(true);
      expect(await repositorio.revocarSesion(sesion!.id, AHORA)).toBe(false);
      expect(await repositorio.revocarSesionesDe(id, AHORA)).toBe(1);
    });
  });

  it('audita con el rol de la aplicación', async () => {
    await enTransaccion(async (repositorio, tx, id) => {
      await repositorio.auditar({
        actorId: id,
        accion: 'admin.login',
        entidadId: id,
        despues: { metodo: 'totp' },
        ip: '127.0.0.1',
      });
      const fila = await tx.auditLog.findFirstOrThrow({ where: { actorId: id } });
      expect(fila).toMatchObject({
        accion: 'admin.login',
        entidad: 'AdminUser',
        entidadId: id,
        despues: { metodo: 'totp' },
      });
    });
  });
});
