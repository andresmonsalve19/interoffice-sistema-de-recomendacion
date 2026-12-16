import { crearClientePrisma } from '@interoffice/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

  it('los fallos de hace más de 24 h se olvidan (el contador vuelve a 1)', async () => {
    await enTransaccion(async (repositorio, tx, id) => {
      for (let n = 1; n <= 4; n++) await repositorio.reservarIntento(id, AHORA);
      expect(await repositorio.reservarIntento(id, minutos(24 * 60 - 1))).toBe(5);
      // Vencido el bloqueo y 24 h después del último intento: empieza de nuevo.
      expect(await repositorio.reservarIntento(id, minutos(2 * 24 * 60))).toBe(1);
      expect((await estado(tx, id)).lockedUntil).toBeNull();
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
    await enTransaccion(async (repositorio, tx, id) => {
      const secreto = Buffer.from('secreto-cifrado-1');
      expect(await repositorio.guardarTotpPendiente(id, secreto, 1)).toBe(true);
      expect(await repositorio.leerTotp(id)).toEqual({
        secretoEnc: new Uint8Array(secreto),
        version: 1,
        activadoAt: null,
      });
      // Otra solicitud cambió el secreto: no se activa el que la persona no tiene.
      expect(
        await repositorio.activarTotp(id, Buffer.from('otro'), 10, ['a', 'b'], 'hash-nuevo', AHORA),
      ).toBe(false);
      const contrasena = async () =>
        (await tx.adminUser.findUniqueOrThrow({ where: { id }, omit: { passwordHash: false } }))
          .passwordHash;
      expect(await contrasena()).not.toBe('hash-nuevo');
      expect(await repositorio.activarTotp(id, secreto, 10, ['a', 'b'], 'hash-nuevo', AHORA)).toBe(
        true,
      );
      expect(await contrasena()).toBe('hash-nuevo');
      expect(await repositorio.activarTotp(id, secreto, 11, ['c'], 'otro-hash', AHORA)).toBe(false);
      expect(await contrasena()).toBe('hash-nuevo');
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
        admin: { activo: true, nombre: 'Prueba', email: 'prueba-integracion@ejemplo.co' },
      });
      expect(await repositorio.buscarSesion('c'.repeat(64))).toBeNull();

      await repositorio.tocarSesion(sesion!.id, minutos(5));
      expect((await repositorio.buscarSesion('a'.repeat(64)))!.lastSeenAt).toEqual(minutos(5));

      expect(await repositorio.revocarSesion(sesion!.id, AHORA)).toBe(true);
      expect(await repositorio.revocarSesion(sesion!.id, AHORA)).toBe(false);
      expect(await repositorio.revocarPendientesDe(id, AHORA)).toBe(0);
      expect(await repositorio.revocarSesionesDe(id, AHORA)).toBe(1);
    });
  });

  const CONTEXTO = { ip: '10.0.0.9', userAgent: 'otro navegador' };

  it('lista las sesiones vivas, pendientes incluidas, y cierra solo las de la persona', async () => {
    await enTransaccion(async (repositorio, tx, id) => {
      const base = { adminId: id, expiresAt: minutos(480), ip: '127.0.0.1', userAgent: 'vitest' };
      const crear = (n: string, datos: { lastSeenAt: Date; mfaVerificadaAt: Date | null }) =>
        repositorio.crearSesion({ ...base, ...datos, tokenHash: n.repeat(64) });
      await crear('1', { lastSeenAt: minutos(-5), mfaVerificadaAt: AHORA });
      await crear('2', { lastSeenAt: minutos(-1), mfaVerificadaAt: AHORA });
      await crear('3', { lastSeenAt: AHORA, mfaVerificadaAt: null }); // pendiente
      await crear('4', { lastSeenAt: minutos(-40), mfaVerificadaAt: AHORA }); // inactiva
      await crear('5', { lastSeenAt: AHORA, mfaVerificadaAt: AHORA });
      const cerrada = (await repositorio.buscarSesion('5'.repeat(64)))!;
      await repositorio.revocarSesion(cerrada.id, AHORA);
      const otro = await tx.adminUser.create({
        data: { email: 'otra-integracion@ejemplo.co', nombre: 'Otra', passwordHash: 'x' },
        select: { id: true },
      });
      await repositorio.crearSesion({
        ...base,
        adminId: otro.id,
        lastSeenAt: AHORA,
        mfaVerificadaAt: AHORA,
        tokenHash: '6'.repeat(64),
      });
      const ajena = (await repositorio.buscarSesion('6'.repeat(64)))!;

      const abiertas = await repositorio.listarSesionesAbiertas(id, AHORA, minutos(-30));
      const [dos, uno] = await Promise.all(
        ['2', '1'].map(async (n) => (await repositorio.buscarSesion(n.repeat(64)))!.id),
      );
      const tres = (await repositorio.buscarSesion('3'.repeat(64)))!.id;
      expect(abiertas.map((s) => s.id)).toEqual([tres, dos, uno]);
      expect(abiertas.map((s) => s.mfaVerificadaAt)).toEqual([null, AHORA, AHORA]);
      expect(abiertas[0]).toMatchObject({ ip: '127.0.0.1', userAgent: 'vitest' });
      expect(Object.keys(abiertas[0]!).sort()).toEqual(
        ['createdAt', 'expiresAt', 'id', 'ip', 'lastSeenAt', 'mfaVerificadaAt', 'userAgent'].sort(),
      );

      expect(await repositorio.revocarSesionDe(id, ajena.id, AHORA)).toBe(false);
      expect((await repositorio.buscarSesion('6'.repeat(64)))!.revokedAt).toBeNull();
      expect(await repositorio.revocarSesionDe(id, uno!, AHORA)).toBe(true);
      expect(await repositorio.revocarSesionDe(id, uno!, AHORA)).toBe(false);
      expect((await repositorio.listarSesionesAbiertas(id, AHORA, minutos(-30))).length).toBe(2);
    });
  });

  it('reautenticar rota la sesión: misma vigencia e inicio, token nuevo y la vieja revocada', async () => {
    await enTransaccion(async (repositorio, tx, id) => {
      const base = { adminId: id, lastSeenAt: AHORA, ip: '127.0.0.1', userAgent: 'vitest' };
      await repositorio.crearSesion({
        ...base,
        tokenHash: 'r'.repeat(64),
        expiresAt: minutos(480),
        mfaVerificadaAt: AHORA,
      });
      const vieja = (await repositorio.buscarSesion('r'.repeat(64)))!;
      expect(vieja.reauthAt).toBeNull();

      expect(
        await repositorio.rotarConReautenticacion(vieja.id, 's'.repeat(64), minutos(1), CONTEXTO),
      ).toBe(true);
      expect((await repositorio.buscarSesion('r'.repeat(64)))!.revokedAt).toEqual(minutos(1));
      const nueva = (await repositorio.buscarSesion('s'.repeat(64)))!;
      expect(nueva).toMatchObject({
        adminId: id,
        expiresAt: minutos(480),
        mfaVerificadaAt: AHORA,
        reauthAt: minutos(1),
        lastSeenAt: minutos(1),
        revokedAt: null,
      });
      expect(nueva.id).not.toBe(vieja.id);
      // «Entró el» en Mi cuenta sigue siendo el ingreso, no la reautenticación.
      const inicio = async (sesionId: string) =>
        (
          await tx.adminSession.findUniqueOrThrow({
            where: { id: sesionId },
            select: { createdAt: true },
          })
        ).createdAt;
      expect(await inicio(nueva.id)).toEqual(await inicio(vieja.id));
      // La revocada ya no rota.
      expect(
        await repositorio.rotarConReautenticacion(vieja.id, 't'.repeat(64), minutos(2), CONTEXTO),
      ).toBe(false);
      expect(await repositorio.buscarSesion('t'.repeat(64))).toBeNull();

      // Ni una pendiente ni una vencida.
      await repositorio.crearSesion({
        ...base,
        tokenHash: 'p'.repeat(64),
        expiresAt: minutos(10),
        mfaVerificadaAt: null,
      });
      const pendiente = (await repositorio.buscarSesion('p'.repeat(64)))!;
      expect(
        await repositorio.rotarConReautenticacion(pendiente.id, 'u'.repeat(64), AHORA, CONTEXTO),
      ).toBe(false);
      expect(
        await repositorio.rotarConReautenticacion(nueva.id, 'v'.repeat(64), minutos(480), CONTEXTO),
      ).toBe(false);
    });
  });

  it('limpia el contador de intentos', async () => {
    await enTransaccion(async (repositorio, tx, id) => {
      for (let n = 1; n <= 5; n++) await repositorio.reservarIntento(id, AHORA);
      await repositorio.limpiarIntentos(id);
      expect(await estado(tx, id)).toEqual({ failedAttempts: 0, lockedUntil: null });
    });
  });

  /** Sesión completa reautenticada en `reauth` (por defecto, AHORA). */
  async function sesionReautenticada(
    repositorio: RepositorioAuthPrisma,
    tx: ConsultasAuth,
    id: string,
    tokenHash: string,
    reauth: Date | null = AHORA,
  ) {
    await repositorio.crearSesion({
      adminId: id,
      tokenHash,
      lastSeenAt: AHORA,
      expiresAt: minutos(480),
      mfaVerificadaAt: AHORA,
      ip: '127.0.0.1',
      userAgent: 'vitest',
    });
    const sesion = (await repositorio.buscarSesion(tokenHash))!;
    await tx.adminSession.update({ where: { id: sesion.id }, data: { reauthAt: reauth } });
    return sesion.id;
  }

  it('reemplaza los códigos solo con TOTP activo y una reautenticación vigente, que gasta', async () => {
    await enTransaccion(async (repositorio, tx, id) => {
      const sesion = await sesionReautenticada(repositorio, tx, id, 'c'.repeat(64));
      const desde = minutos(-5);
      // Sin TOTP activo no hay códigos que reemplazar.
      expect(await repositorio.reemplazarCodigos(id, ['n1'], sesion, AHORA, desde)).toBe(false);
      await tx.adminSession.update({ where: { id: sesion }, data: { reauthAt: AHORA } });
      await tx.adminUser.update({
        where: { id },
        data: {
          totpSecretEnc: new Uint8Array([1, 2, 3]),
          totpKeyVersion: 1,
          totpActivadoAt: AHORA,
          recoveryCodesHash: ['v1', 'v2'],
        },
      });
      // Reautenticación vencida: no cambia nada.
      expect(await repositorio.reemplazarCodigos(id, ['n1'], sesion, AHORA, AHORA)).toBe(false);
      expect(
        await repositorio.reemplazarCodigos(id, ['n1', 'n2', 'n3'], sesion, AHORA, desde),
      ).toBe(true);
      expect(await repositorio.consumirCodigo(id, 'v1', AHORA)).toBeNull();
      expect(await repositorio.consumirCodigo(id, 'n2', AHORA)).toBe(2);
      // Se gastó: una segunda vez no sirve.
      expect((await repositorio.buscarSesion('c'.repeat(64)))!.reauthAt).toBeNull();
      expect(await repositorio.reemplazarCodigos(id, ['x'], sesion, AHORA, desde)).toBe(false);
    });
  });

  it('cambia la contraseña y revoca las demás sesiones en una sentencia', async () => {
    await enTransaccion(async (repositorio, tx, id) => {
      const base = {
        adminId: id,
        lastSeenAt: AHORA,
        expiresAt: minutos(480),
        ip: '127.0.0.1',
        userAgent: 'vitest',
      };
      const queda = await sesionReautenticada(repositorio, tx, id, '1'.repeat(64));
      await repositorio.crearSesion({ ...base, tokenHash: '2'.repeat(64), mfaVerificadaAt: AHORA });
      await repositorio.crearSesion({ ...base, tokenHash: '3'.repeat(64), mfaVerificadaAt: null });
      await repositorio.crearSesion({ ...base, tokenHash: '4'.repeat(64), mfaVerificadaAt: AHORA });
      const yaCerrada = (await repositorio.buscarSesion('4'.repeat(64)))!;
      await repositorio.revocarSesion(yaCerrada.id, AHORA);
      const desde = minutos(-4);

      expect(await repositorio.cambiarContrasena(id, 'hash-nuevo', queda, minutos(1), desde)).toBe(
        2,
      );
      const fila = await tx.adminUser.findUniqueOrThrow({
        where: { id },
        select: { passwordHash: true, updatedAt: true },
      });
      expect(fila).toEqual({ passwordHash: 'hash-nuevo', updatedAt: minutos(1) });
      expect((await repositorio.buscarSesion('1'.repeat(64)))!).toMatchObject({
        revokedAt: null,
        reauthAt: null, // gastada
      });
      expect((await repositorio.buscarSesion('2'.repeat(64)))!.revokedAt).toEqual(minutos(1));
      expect((await repositorio.buscarSesion('3'.repeat(64)))!.revokedAt).toEqual(minutos(1));
      // La que ya estaba cerrada conserva su fecha.
      expect((await repositorio.buscarSesion('4'.repeat(64)))!.revokedAt).toEqual(AHORA);

      // Ya gastada: un segundo cambio no pasa.
      expect(await repositorio.cambiarContrasena(id, 'otro', queda, minutos(2), desde)).toBeNull();
    });
  });

  it('no cambia la contraseña desde una sesión revocada, ajena o de una cuenta inactiva', async () => {
    await enTransaccion(async (repositorio, tx, id) => {
      const desde = minutos(-5);
      const sinCambio = async () =>
        expect(
          (await tx.adminUser.findUniqueOrThrow({ where: { id }, select: { passwordHash: true } }))
            .passwordHash,
        ).toBe('x');

      // Revocada por otra solicitud (p. ej. "cerrar todas") después de pasar la guardia.
      const revocada = await sesionReautenticada(repositorio, tx, id, '5'.repeat(64));
      await repositorio.revocarSesionesDe(id, AHORA);
      expect(await repositorio.cambiarContrasena(id, 'malo', revocada, AHORA, desde)).toBeNull();
      await sinCambio();

      // De otra cuenta.
      const otra = await tx.adminUser.create({
        data: { email: 'otra-integracion@ejemplo.co', nombre: 'Otra', passwordHash: 'y' },
        select: { id: true },
      });
      const ajena = await sesionReautenticada(repositorio, tx, otra.id, '6'.repeat(64));
      expect(await repositorio.cambiarContrasena(id, 'malo', ajena, AHORA, desde)).toBeNull();
      await sinCambio();

      // Cuenta inactiva.
      const viva = await sesionReautenticada(repositorio, tx, id, '7'.repeat(64));
      await tx.adminUser.update({ where: { id }, data: { activo: false } });
      expect(await repositorio.cambiarContrasena(id, 'malo', viva, AHORA, desde)).toBeNull();
      await sinCambio();
      expect((await repositorio.buscarSesion('7'.repeat(64)))!.revokedAt).toBeNull();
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

describe.skipIf(!conBd)(
  'RepositorioAuthPrisma con solicitudes simultáneas (varias conexiones)',
  () => {
    // Sin transacción que envuelva: cada operación va por su propia conexión, como en producción.
    // No audita, así que el admin de prueba se puede borrar al final (sus sesiones caen en cascada).
    const prisma = crearClientePrisma(process.env['DATABASE_URL'] ?? '', { maxConexiones: 10 });
    const repositorio = new RepositorioAuthPrisma(prisma);
    let id = '';

    beforeAll(async () => {
      const admin = await prisma.adminUser.create({
        data: {
          email: `carreras-${randomUUID()}@ejemplo.co`,
          nombre: 'Carreras',
          passwordHash: 'x',
          recoveryCodesHash: ['unico'],
        },
        select: { id: true },
      });
      id = admin.id;
    });

    afterAll(async () => {
      if (id) await prisma.adminUser.delete({ where: { id } });
      await prisma.$disconnect();
    });

    const diez = <T>(operacion: () => Promise<T>) =>
      Promise.all(Array.from({ length: 10 }, operacion));

    it('10 intentos a la vez: solo 5 se reservan (1 a 5) y el resto encuentra el bloqueo', async () => {
      const resultados = await diez(() => repositorio.reservarIntento(id, AHORA));
      expect(resultados.filter((r) => r !== null).sort()).toEqual([1, 2, 3, 4, 5]);
      expect(resultados.filter((r) => r === null)).toHaveLength(5);
    });

    it('el mismo código de recuperación o paso TOTP, 10 veces a la vez: gana uno', async () => {
      const codigos = await diez(() => repositorio.consumirCodigo(id, 'unico', AHORA));
      expect(codigos.filter((r) => r !== null)).toEqual([0]);
      const pasos = await diez(() => repositorio.usarPasoTotp(id, 500));
      expect(pasos.filter(Boolean)).toHaveLength(1);
    });

    it('la misma sesión pendiente, canjeada 10 veces a la vez: gana una', async () => {
      await repositorio.crearSesion({
        adminId: id,
        tokenHash: randomUUID().replaceAll('-', '').padEnd(64, '0'),
        lastSeenAt: AHORA,
        expiresAt: minutos(10),
        mfaVerificadaAt: null,
        ip: '127.0.0.1',
        userAgent: 'prueba',
      });
      const sesion = await prisma.adminSession.findFirstOrThrow({ where: { adminId: id } });
      const canjes = await diez(() => repositorio.revocarSesion(sesion.id, AHORA));
      expect(canjes.filter(Boolean)).toHaveLength(1);
    });

    /** Una sesión completa nueva de la persona de prueba, con o sin reautenticación. */
    async function sesionCompleta(reauthAt: Date | null) {
      const sesion = await prisma.adminSession.create({
        data: {
          adminId: id,
          tokenHash: randomUUID().replaceAll('-', '').padEnd(64, '0'),
          lastSeenAt: AHORA,
          expiresAt: minutos(480),
          mfaVerificadaAt: AHORA,
          reauthAt,
          ip: '127.0.0.1',
          userAgent: 'prueba',
        },
        select: { id: true },
      });
      return sesion.id;
    }

    it('la misma sesión, reautenticada 10 veces a la vez: rota una sola vez', async () => {
      const sesion = await sesionCompleta(null);
      const rotaciones = await diez(() =>
        repositorio.rotarConReautenticacion(
          sesion,
          randomUUID().replaceAll('-', '').padEnd(64, '0'),
          AHORA,
          { ip: '127.0.0.1', userAgent: 'prueba' },
        ),
      );
      expect(rotaciones.filter(Boolean)).toHaveLength(1);
      const vivas = await prisma.adminSession.count({
        where: { adminId: id, revokedAt: null, reauthAt: AHORA },
      });
      expect(vivas).toBe(1);
    });

    it('la misma reautenticación, gastada 10 veces a la vez: un solo cambio de contraseña', async () => {
      const sesion = await sesionCompleta(AHORA);
      const cambios = await diez(() =>
        repositorio.cambiarContrasena(id, `hash-${randomUUID()}`, sesion, AHORA, minutos(-5)),
      );
      expect(cambios.filter((c) => c !== null)).toHaveLength(1);
      const fila = await prisma.adminSession.findUniqueOrThrow({
        where: { id: sesion },
        select: { reauthAt: true, revokedAt: true },
      });
      expect(fila).toEqual({ reauthAt: null, revokedAt: null });
    });
  },
);
