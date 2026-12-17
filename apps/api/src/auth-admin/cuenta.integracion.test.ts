import { afterAll, describe, expect, it } from 'vitest';
import type { ClientePrisma } from '@interoffice/db';
import { clientePruebas, conApp, cuerpo, TOPE_E2E } from '../pruebas/app-bd.prueba.js';
import { hashCodigoRecuperacion } from './codigos.js';
import { hashContrasena } from './contrasenas.js';
import { totp } from './totp.js';

/** Mi cuenta (docs/11 etapa 7): datos, correo nuevo con código y cambio de app autenticadora. */

const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function desdeBase32(texto: string): Buffer {
  let bits = '';
  for (const letra of texto.replace(/=+$/, '')) {
    bits += ALFABETO.indexOf(letra).toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

interface MiCuenta {
  nombre: string;
  correo: string;
  appConfigurada: string | null;
  codigosRestantes: number;
  correoPendiente: string | null;
}

describe.skipIf(!process.env['PRUEBAS_BD'])('Mi cuenta (integración)', () => {
  const prisma: ClientePrisma = clientePruebas();
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it(
    'cambia el nombre de una vez y el correo solo con el código que llega al correo nuevo',
    () =>
      conApp(prisma, async ({ enviar, reautenticar, bd, adminId, correosAdmin }) => {
        const inicial = cuerpo<MiCuenta>(await enviar('GET', '/admin-api/cuenta'));
        expect(inicial).toMatchObject({ nombre: 'Admin E2E', correo: 'e2e@ejemplo.co' });

        // Sin reautenticación no se guarda.
        const datos = { nombre: 'Ana  Admin', correo: 'Nuevo@Ejemplo.co' };
        expect((await enviar('PUT', '/admin-api/cuenta/datos', datos)).statusCode).toBe(403);

        await reautenticar();
        for (const malo of [
          { nombre: '', correo: 'a@ejemplo.co' },
          { nombre: 'Ana‮', correo: 'a@ejemplo.co' },
          { nombre: 'Ana', correo: 'no-es-correo' },
          { nombre: 'Ana', correo: 'a@ejemplo.co', rol: 'otro' },
        ]) {
          expect((await enviar('PUT', '/admin-api/cuenta/datos', malo)).statusCode).toBe(400);
        }
        const guardado = cuerpo<MiCuenta>(await enviar('PUT', '/admin-api/cuenta/datos', datos));
        // El nombre cambia ya; el correo sigue igual, esperando el código.
        expect(guardado).toMatchObject({
          nombre: 'Ana Admin',
          correo: 'e2e@ejemplo.co',
          correoPendiente: 'nuevo@ejemplo.co',
        });
        const enviado = correosAdmin.find((c) => c.tipo === 'codigo');
        expect(enviado?.destino).toBe('nuevo@ejemplo.co');
        expect(enviado?.contenido).toMatch(/^\d{6}$/);
        // El código no queda en claro en la BD.
        const fila = await bd.adminUser.findUniqueOrThrow({
          where: { id: adminId },
          select: { correoNuevoCodigo: true },
        });
        expect(fila.correoNuevoCodigo).toMatch(/^[0-9a-f]{64}$/);
        expect(fila.correoNuevoCodigo).not.toContain(enviado?.contenido ?? '');

        const equivocado = enviado?.contenido === '000000' ? '111111' : '000000';
        const fallo = await enviar('POST', '/admin-api/cuenta/correo/confirmar', {
          codigo: equivocado,
        });
        expect(fallo.statusCode).toBe(400);
        expect(cuerpo<{ error: string }>(fallo).error).toBe('codigo_incorrecto');

        const confirmado = cuerpo<MiCuenta>(
          await enviar('POST', '/admin-api/cuenta/correo/confirmar', {
            codigo: enviado?.contenido,
          }),
        );
        expect(confirmado).toMatchObject({ correo: 'nuevo@ejemplo.co', correoPendiente: null });
        // Aviso al correo anterior, con el nuevo enmascarado.
        const aviso = correosAdmin.find((c) => c.tipo === 'aviso');
        expect(aviso?.destino).toBe('e2e@ejemplo.co');
        expect(aviso?.contenido).not.toBe('nuevo@ejemplo.co');

        const acciones = await bd.auditLog.findMany({
          where: { entidadId: adminId, accion: { startsWith: 'admin.' } },
          select: { accion: true, despues: true },
          orderBy: { createdAt: 'asc' },
        });
        expect(acciones.map((a) => a.accion)).toEqual(
          expect.arrayContaining([
            'admin.nombre_cambiado',
            'admin.correo_codigo_enviado',
            'admin.correo_codigo_fallido',
            'admin.correo_cambiado',
          ]),
        );
        // La auditoría no guarda los correos completos.
        expect(JSON.stringify(acciones)).not.toContain('nuevo@ejemplo.co');
      }),
    TOPE_E2E,
  );

  it(
    'descarta el correo nuevo a los 5 códigos equivocados y rechaza uno de otra cuenta',
    () =>
      conApp(prisma, async ({ enviar, reautenticar, bd, correosAdmin }) => {
        await bd.adminUser.create({
          data: { email: 'otra@ejemplo.co', nombre: 'Otra', passwordHash: 'x' },
        });
        await reautenticar();
        const enUso = await enviar('PUT', '/admin-api/cuenta/datos', {
          nombre: 'Admin E2E',
          correo: 'otra@ejemplo.co',
        });
        expect(enUso.statusCode).toBe(409);
        expect(correosAdmin).toHaveLength(0);

        await enviar('PUT', '/admin-api/cuenta/datos', {
          nombre: 'Admin E2E',
          correo: 'tercera@ejemplo.co',
        });
        const codigo = correosAdmin[0]?.contenido ?? '';
        const equivocado = codigo === '000000' ? '111111' : '000000';
        let ultimo = '';
        for (let i = 0; i < 5; i++) {
          const r = await enviar('POST', '/admin-api/cuenta/correo/confirmar', {
            codigo: equivocado,
          });
          ultimo = cuerpo<{ error: string }>(r).error;
        }
        expect(ultimo).toBe('codigo_agotado');
        // Ni el código bueno sirve ya.
        const tarde = await enviar('POST', '/admin-api/cuenta/correo/confirmar', { codigo });
        expect(tarde.statusCode).toBe(409);
        const cuenta = cuerpo<MiCuenta>(await enviar('GET', '/admin-api/cuenta'));
        expect(cuenta).toMatchObject({ correo: 'e2e@ejemplo.co', correoPendiente: null });
      }),
    TOPE_E2E,
  );

  it(
    'cambia de app: la nueva sirve al confirmar su código, también sin la app con un código de recuperación',
    () =>
      conApp(prisma, async ({ enviar, reautenticar, bd, adminId, correosAdmin }) => {
        expect((await enviar('POST', '/admin-api/cuenta/app/nueva')).statusCode).toBe(403);
        // Otra sesión abierta de la misma cuenta (otro equipo, quizá el celular perdido).
        const otra = await bd.adminSession.create({
          data: {
            adminId,
            tokenHash: 'f'.repeat(64),
            expiresAt: new Date(Date.now() + 60 * 60_000),
            mfaVerificadaAt: new Date(),
            ip: '127.0.0.1',
            userAgent: 'otro equipo',
          },
          select: { id: true },
        });

        await reautenticar();
        const nueva = cuerpo<{ secreto: string; uri: string }>(
          await enviar('POST', '/admin-api/cuenta/app/nueva'),
        );
        expect(nueva.uri).toMatch(/^otpauth:\/\/totp\//);
        // La confirmación de identidad se gastó en este cambio.
        expect((await enviar('POST', '/admin-api/cuenta/app/nueva')).statusCode).toBe(403);
        const antes = await bd.adminUser.findUniqueOrThrow({
          where: { id: adminId },
          select: { totpSecretEnc: true },
        });
        // Un código equivocado no la activa.
        const secreto = desdeBase32(nueva.secreto);
        const bueno = totp(secreto, Date.now());
        const malo = bueno === '000000' ? '111111' : '000000';
        expect(
          (await enviar('POST', '/admin-api/cuenta/app/activar', { codigo: malo })).statusCode,
        ).toBe(401);
        const activada = cuerpo<MiCuenta>(
          await enviar('POST', '/admin-api/cuenta/app/activar', { codigo: bueno }),
        );
        expect(activada.appConfigurada).not.toBeNull();
        // Se cerraron las demás sesiones y llegó el aviso al correo de la cuenta.
        const cerrada = await bd.adminSession.findUniqueOrThrow({
          where: { id: otra.id },
          select: { revokedAt: true },
        });
        expect(cerrada.revokedAt).not.toBeNull();
        expect(correosAdmin.map((c) => c.tipo)).toContain('aviso_app');
        const despues = await bd.adminUser.findUniqueOrThrow({
          where: { id: adminId },
          select: { totpSecretEnc: true, totpNuevoEnc: true },
        });
        expect(despues.totpNuevoEnc).toBeNull();
        expect(Buffer.from(despues.totpSecretEnc ?? [])).not.toEqual(
          Buffer.from(antes.totpSecretEnc ?? []),
        );
        // Ya no hay nada pendiente.
        expect(
          (await enviar('POST', '/admin-api/cuenta/app/activar', { codigo: bueno })).statusCode,
        ).toBe(409);

        // Sin la app: contraseña y un código de recuperación, que se gasta.
        await bd.adminSession.updateMany({ where: { adminId }, data: { reauthAt: null } });
        await bd.adminUser.update({
          where: { id: adminId },
          data: {
            passwordHash: await hashContrasena('Una frase larga de prueba 42'),
            recoveryCodesHash: [
              hashCodigoRecuperacion('AAAA-BBBB-CCCC-DDDD-EEEE-FFFF'),
              hashCodigoRecuperacion('GGGG-HHHH-JJJJ-KKKK-LLLL-MMMM'),
            ],
          },
        });
        const sinApp = await enviar('POST', '/admin-api/cuenta/app/nueva-sin-app', {
          contrasena: 'Una frase larga de prueba 42',
          codigo: 'aaaa-bbbb-cccc-dddd-eeee-ffff',
        });
        expect(sinApp.statusCode).toBe(200);
        expect(cuerpo<{ codigosRestantes: number }>(sinApp).codigosRestantes).toBe(1);
        // El mismo código no sirve dos veces.
        const repetido = await enviar('POST', '/admin-api/cuenta/app/nueva-sin-app', {
          contrasena: 'Una frase larga de prueba 42',
          codigo: 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF',
        });
        expect(repetido.statusCode).toBe(401);

        const acciones = await bd.auditLog.findMany({
          where: { entidadId: adminId },
          select: { accion: true, despues: true },
          orderBy: { createdAt: 'asc' },
        });
        expect(acciones.map((a) => a.accion)).toEqual(
          expect.arrayContaining(['admin.app_cambio_iniciado', 'admin.app_cambiada']),
        );
        expect(acciones.find((a) => a.accion === 'admin.app_cambiada')?.despues).toEqual({
          sesionesCerradas: 1,
        });
        expect(
          acciones.filter((a) => a.accion === 'admin.app_cambio_iniciado').map((a) => a.despues),
        ).toEqual([
          { metodo: 'reautenticacion' },
          { metodo: 'codigo_recuperacion', codigosRestantes: 1 },
        ]);
      }),
    TOPE_E2E,
  );
});
