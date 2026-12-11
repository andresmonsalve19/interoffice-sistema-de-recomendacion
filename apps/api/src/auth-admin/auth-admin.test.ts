import { Controller, Delete, Get, Global, HttpCode, Module, Post } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { crearAppCon } from '../app.js';
import { descifrar } from '../comun/cifrado.js';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { ENTORNO, PRISMA, RELOJ } from '../configuracion.js';
import { ENTORNO_PRUEBA } from '../entorno.prueba.js';
import { AuthAdminModule } from './auth-admin.module.js';
import {
  INACTIVIDAD_MS,
  type SesionAdmin,
  VIGENCIA_MAXIMA_MS,
  VIGENCIA_PENDIENTE_MS,
  VIGENCIA_REAUTENTICACION_MS,
} from './auth-admin.service.js';
import { hashContrasena } from './contrasenas.js';
import { CABECERA_CSRF, tokenCsrf } from './csrf.js';
import { NOMBRE_GALLETA } from './galleta.js';
import { Reautenticacion, SesionActual } from './guardia.js';
import { REPOSITORIO_AUTH } from './repositorio.js';
import { type AdminEnMemoria, RepositorioAuthMemoria } from './repositorio-memoria.prueba.js';
import { hotp, pasoTotp } from './totp.js';

const CORREO = 'ana@ejemplo.co';
const CONTRASENA = 'una contraseña de prueba bastante larga';
const MENSAJE_CREDENCIALES =
  'Correo, contraseña o código incorrectos. Tras varios intentos fallidos la cuenta se bloquea por un tiempo.';

const repositorio = new RepositorioAuthMemoria();
let ahora = Date.parse('2026-12-11T15:00:00Z');

@Global()
@Module({
  providers: [
    { provide: ENTORNO, useValue: ENTORNO_PRUEBA },
    { provide: RELOJ, useValue: () => ahora },
    // Solo para la ruta de la auditoría (su SQL se prueba contra PostgreSQL).
    { provide: PRISMA, useValue: { auditLog: { findMany: () => Promise.resolve([]) } } },
  ],
  exports: [ENTORNO, RELOJ, PRISMA],
})
class ConfiguracionPrueba {}

@Controller()
class RutasPrueba {
  /** Ruta del admin sin @AccesoAdmin: debe quedar protegida por defecto. */
  @Get('admin-api/prueba')
  protegida(@SesionActual() sesion: SesionAdmin) {
    return { nombre: sesion.nombre };
  }

  /** `/admin-api` sin barra final también es del admin. */
  @Get('admin-api')
  raiz(@SesionActual() sesion: SesionAdmin) {
    return { nombre: sesion.nombre };
  }

  /** Comparte el comienzo del prefijo, pero no es del admin. */
  @Get('admin-apix')
  parecida() {
    return { ok: true };
  }

  @Get('api/prueba')
  publica() {
    return { ok: true };
  }

  /** Un cambio fuera del admin: no pasa por el origen ni el CSRF del admin. */
  @Post('api/prueba')
  @HttpCode(200)
  cambioPublico() {
    return { ok: true };
  }

  /** Un cambio con DELETE: también exige el origen. */
  @Delete('admin-api/prueba')
  @HttpCode(204)
  borrar() {}

  /** Acción sensible de prueba (como borrar una lista o importar en modo reemplazo). */
  @Post('admin-api/prueba/sensible')
  @HttpCode(200)
  @Reautenticacion()
  sensible() {
    return { ok: true };
  }
}

@Module({
  imports: [
    ConfiguracionPrueba,
    AuthAdminModule.con({ provide: REPOSITORIO_AUTH, useValue: repositorio }),
    AuditoriaModule,
  ],
  controllers: [RutasPrueba],
})
class PruebaModule {}

describe('autenticación del admin (HTTP)', () => {
  let app: NestFastifyApplication;
  let hash: string;
  let admin: AdminEnMemoria;

  beforeAll(async () => {
    hash = await hashContrasena(CONTRASENA);
    app = await crearAppCon(PruebaModule, ENTORNO_PRUEBA);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    repositorio.admins.clear();
    repositorio.sesiones.clear();
    repositorio.auditoria.length = 0;
    ahora = Date.parse('2026-12-11T15:00:00Z');
    admin = repositorio.agregarAdmin({
      email: CORREO,
      passwordHash: hash,
      enrolarAntesDe: new Date(ahora + 24 * 3_600_000),
    });
  });

  // ─── Auxiliares ───

  /** Como el panel: con el origen y, si hay sesión, la cookie y su token CSRF. */
  function enviar(metodo: 'GET' | 'POST', url: string, token?: string, cuerpo?: object) {
    const cabeceras: Record<string, string> = { origin: ENTORNO_PRUEBA.ADMIN_ORIGEN };
    if (token) {
      cabeceras['cookie'] = `${NOMBRE_GALLETA}=${token}`;
      cabeceras[CABECERA_CSRF] = tokenCsrf(token);
    }
    return app.inject({
      method: metodo,
      url,
      ...(cuerpo ? { payload: cuerpo } : {}),
      headers: cabeceras,
    });
  }

  function tokenDe(respuesta: LightMyRequestResponse): string {
    const galleta = String(respuesta.headers['set-cookie'] ?? '');
    const token = new RegExp(`^${NOMBRE_GALLETA}=([A-Za-z0-9_-]{43});`).exec(galleta)?.[1];
    if (!token) throw new Error(`Sin cookie de sesión (estado ${respuesta.statusCode})`);
    return token;
  }

  function codigo(desfase = 0) {
    const secreto = descifrar(
      ENTORNO_PRUEBA.MASTER_KEY,
      admin.totpSecretEnc!,
      `AdminUser:totpSecretEnc:${admin.id}`,
    );
    return hotp(secreto, pasoTotp(ahora) + desfase);
  }

  const login = (contrasena = CONTRASENA, correo = CORREO) =>
    enviar('POST', '/admin-api/auth/login', undefined, { correo, contrasena });

  /** Enrola el TOTP y devuelve el token de la sesión completa y los códigos. */
  async function enrolar() {
    const pendiente = tokenDe(await login());
    expect((await enviar('POST', '/admin-api/auth/totp/enrolar', pendiente)).statusCode).toBe(200);
    const activada = await enviar('POST', '/admin-api/auth/totp/activar', pendiente, {
      codigo: codigo(),
    });
    expect(activada.statusCode).toBe(200);
    const { codigosRecuperacion } = activada.json<{ codigosRecuperacion: string[] }>();
    ahora += 30_000; // el código de la activación ya no sirve
    return { token: tokenDe(activada), codigos: codigosRecuperacion };
  }

  /** Login completo con contraseña + TOTP (el TOTP ya enrolado). */
  async function entrar() {
    const pendiente = tokenDe(await login());
    const respuesta = await enviar('POST', '/admin-api/auth/totp', pendiente, {
      codigo: codigo(),
    });
    expect(respuesta.statusCode).toBe(200);
    ahora += 30_000;
    return tokenDe(respuesta);
  }

  // ─── Primer paso: contraseña ───

  describe('login', () => {
    it('sin TOTP enrolado: deja una sesión pendiente de 10 min en una cookie __Host-', async () => {
      const respuesta = await login();
      expect(respuesta.statusCode).toBe(200);
      // El token CSRF es el de ESTA sesión (pendiente).
      expect(respuesta.json()).toEqual({
        siguientePaso: 'enrolar_totp',
        csrf: tokenCsrf(tokenDe(respuesta)),
      });
      expect(respuesta.headers['set-cookie']).toMatch(
        new RegExp(
          `^${NOMBRE_GALLETA}=[A-Za-z0-9_-]{43}; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Strict$`,
        ),
      );
      const [sesion] = repositorio.sesiones.values();
      expect(sesion).toMatchObject({ mfaVerificadaAt: null, ip: '127.0.0.1' });
      // En la BD solo queda el hash del token.
      expect(sesion!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(sesion!.tokenHash).not.toBe(tokenDe(respuesta));
    });

    it('con TOTP enrolado pide el código', async () => {
      await enrolar();
      expect((await login()).json()).toMatchObject({ siguientePaso: 'totp' });
    });

    it('normaliza el correo (mayúsculas y espacios)', async () => {
      expect((await login(CONTRASENA, '  ANA@Ejemplo.CO ')).statusCode).toBe(200);
    });

    it.each([
      ['contraseña errada', () => login('otra contraseña')],
      ['correo desconocido', () => login(CONTRASENA, 'nadie@ejemplo.co')],
      [
        'cuenta inactiva',
        () => {
          admin.activo = false;
          return login();
        },
      ],
    ])('%s: 401 con el mismo mensaje y sin cookie', async (_caso, intentar) => {
      const respuesta = await intentar();
      expect(respuesta.statusCode).toBe(401);
      expect(respuesta.json()).toEqual({
        error: 'credenciales_invalidas',
        mensaje: MENSAJE_CREDENCIALES,
      });
      expect(respuesta.headers['set-cookie']).toBeUndefined();
      expect(repositorio.sesiones.size).toBe(0);
    });

    it('la auditoría no guarda el correo ni la contraseña', async () => {
      await login('otra contraseña');
      await login(CONTRASENA, 'nadie@ejemplo.co');
      await login();
      const texto = JSON.stringify(repositorio.auditoria);
      expect(texto).not.toContain('ejemplo.co');
      expect(texto).not.toContain('contraseña');
      expect(repositorio.auditoria).toEqual([
        expect.objectContaining({
          actorId: admin.id,
          accion: 'admin.login_fallido',
          despues: { motivo: 'contrasena', intento: 1, bloqueada: false },
          ip: '127.0.0.1',
        }),
        expect.objectContaining({
          actorId: null,
          accion: 'admin.login_fallido',
          despues: { motivo: 'correo_desconocido' },
        }),
      ] as unknown[]);
    });

    it.each([
      ['correo inválido', { correo: 'no-es-correo', contrasena: 'x' }],
      ['contraseña vacía', { correo: CORREO, contrasena: '' }],
      ['contraseña de más de 256', { correo: CORREO, contrasena: 'a'.repeat(257) }],
      ['campos de más', { correo: CORREO, contrasena: CONTRASENA, extra: 'x' }],
    ])('400 si llega %s (no cuenta como intento)', async (_caso, cuerpo) => {
      const respuesta = await enviar('POST', '/admin-api/auth/login', undefined, cuerpo);
      expect(respuesta.statusCode).toBe(400);
      expect(respuesta.json<{ error: string }>().error).toBe('entrada_invalida');
      expect(admin.failedAttempts).toBe(0);
    });
  });

  // ─── Bloqueo progresivo ───

  describe('bloqueo progresivo', () => {
    it('5 fallos bloquean 15 min, incluso con la contraseña correcta', async () => {
      for (let i = 1; i <= 4; i++) await login('mala');
      expect(admin.lockedUntil).toBeNull();
      await login('mala');
      expect(admin.lockedUntil).toEqual(new Date(ahora + 15 * 60_000));

      const bloqueado = await login();
      expect(bloqueado.statusCode).toBe(401);
      expect(bloqueado.json<{ mensaje: string }>().mensaje).toBe(MENSAJE_CREDENCIALES);
      expect(repositorio.auditoria.at(-1)).toMatchObject({ accion: 'admin.acceso_bloqueado' });
      // Mientras está bloqueada, los intentos no se cuentan (ni se verifican).
      expect(admin.failedAttempts).toBe(5);

      ahora += 15 * 60_000;
      expect((await login()).statusCode).toBe(200);
    });

    it('después del primer bloqueo, cada fallo bloquea el doble (30 min, 60 min…)', async () => {
      for (let i = 1; i <= 5; i++) await login('mala');
      ahora += 15 * 60_000;
      await login('mala');
      expect(admin.lockedUntil).toEqual(new Date(ahora + 30 * 60_000));
      ahora += 30 * 60_000;
      await login('mala');
      expect(admin.lockedUntil).toEqual(new Date(ahora + 60 * 60_000));
    });

    it('los fallos de hace más de 24 h se olvidan', async () => {
      admin.enrolarAntesDe = new Date(ahora + 72 * 3_600_000);
      for (let i = 1; i <= 4; i++) await login('mala');
      ahora += 24 * 3_600_000;
      await login('mala');
      expect(admin.failedAttempts).toBe(1);
      expect(admin.lockedUntil).toBeNull();
    });

    it('la contraseña correcta no borra los fallos: los borra el ingreso completo', async () => {
      await enrolar();
      for (let i = 1; i <= 3; i++) await login('mala');
      tokenDe(await login());
      expect(admin.failedAttempts).toBe(3);
      await entrar();
      expect(admin.failedAttempts).toBe(0);
    });

    it('los códigos TOTP errados también cuentan y, al bloquear, anulan la sesión pendiente', async () => {
      await enrolar();
      const pendiente = tokenDe(await login());
      for (let i = 1; i <= 5; i++) {
        const respuesta = await enviar('POST', '/admin-api/auth/totp', pendiente, {
          codigo: i === 5 ? '000000' : codigo(5),
        });
        expect(respuesta.statusCode).toBe(401);
      }
      expect(admin.lockedUntil).not.toBeNull();
      // La sesión pendiente ya no sirve ni con el código correcto.
      const despues = await enviar('POST', '/admin-api/auth/totp', pendiente, { codigo: codigo() });
      expect(despues.statusCode).toBe(401);
      expect(despues.json<{ error: string }>().error).toBe('no_autenticado');
    });
  });

  // ─── Enrolamiento del TOTP ───

  describe('enrolamiento', () => {
    it('entrega el secreto y la URI, activa con un código y entrega 10 códigos', async () => {
      const pendiente = tokenDe(await login());
      const enrolado = await enviar('POST', '/admin-api/auth/totp/enrolar', pendiente);
      expect(enrolado.statusCode).toBe(200);
      const { secreto, uri } = enrolado.json<{ secreto: string; uri: string }>();
      expect(secreto).toMatch(/^[A-Z2-7]{32}$/);
      expect(uri).toBe(
        `otpauth://totp/Interoffice%20Admin:ana%40ejemplo.co?secret=${secreto}&issuer=Interoffice+Admin&algorithm=SHA1&digits=6&period=30`,
      );
      // El secreto queda cifrado: no aparece en claro en la fila.
      expect(Buffer.from(admin.totpSecretEnc!).toString('latin1')).not.toContain(secreto);

      const activada = await enviar('POST', '/admin-api/auth/totp/activar', pendiente, {
        codigo: codigo(),
      });
      expect(activada.statusCode).toBe(200);
      const cuerpo = activada.json<{
        nombre: string;
        codigosRecuperacion: string[];
      }>();
      expect(cuerpo).toMatchObject({
        nombre: 'Admin de prueba',
        csrf: tokenCsrf(tokenDe(activada)),
      });
      expect(cuerpo.codigosRecuperacion).toHaveLength(10);
      expect(admin.recoveryCodesHash).toHaveLength(10);
      expect(admin.totpActivadoAt).not.toBeNull();

      // Rotación: la sesión completa tiene otro token y la pendiente quedó anulada.
      const completa = tokenDe(activada);
      expect(completa).not.toBe(pendiente);
      expect((await enviar('GET', '/admin-api/auth/sesion', pendiente)).statusCode).toBe(401);
      const sesion = await enviar('GET', '/admin-api/auth/sesion', completa);
      expect(sesion.statusCode).toBe(200);
      expect(sesion.json()).toEqual({
        nombre: 'Admin de prueba',
        csrf: tokenCsrf(completa),
        reautenticacionHasta: null,
      });
      expect(activada.headers['set-cookie']).toContain('Max-Age=28800;');
      expect(repositorio.auditoria.map((e) => e.accion)).toEqual([
        'admin.totp_enrolamiento_iniciado',
        'admin.totp_activado',
        'admin.login',
      ]);
    });

    it('un código errado no activa el TOTP', async () => {
      const pendiente = tokenDe(await login());
      await enviar('POST', '/admin-api/auth/totp/enrolar', pendiente);
      const respuesta = await enviar('POST', '/admin-api/auth/totp/activar', pendiente, {
        codigo: codigo(3),
      });
      expect(respuesta.statusCode).toBe(401);
      expect(admin.totpActivadoAt).toBeNull();
      expect(admin.failedAttempts).toBe(1);
    });

    it('activar sin haber generado el QR responde 409 y no cuenta el intento', async () => {
      const pendiente = tokenDe(await login());
      const respuesta = await enviar('POST', '/admin-api/auth/totp/activar', pendiente, {
        codigo: '123456',
      });
      expect(respuesta.statusCode).toBe(409);
      expect(respuesta.json<{ error: string }>().error).toBe('totp_sin_enrolar');
      expect(admin.failedAttempts).toBe(0);
    });

    it('vencido el plazo para enrolar (24 h), la contraseña ya no sirve', async () => {
      ahora += 24 * 3_600_000;
      const respuesta = await login();
      expect(respuesta.statusCode).toBe(401);
      expect(respuesta.json<{ mensaje: string }>().mensaje).toBe(MENSAJE_CREDENCIALES);
      expect(admin.failedAttempts).toBe(0);
      expect(repositorio.auditoria.at(-1)).toMatchObject({
        accion: 'admin.login_fallido',
        despues: { motivo: 'enrolamiento_vencido' },
      });
    });

    it('una cuenta sin plazo ni TOTP no entra', async () => {
      admin.enrolarAntesDe = null;
      expect((await login()).statusCode).toBe(401);
    });

    it('el plazo no aplica cuando el TOTP ya está activo', async () => {
      await enrolar();
      ahora += 48 * 3_600_000;
      await entrar();
    });

    it('al activar el TOTP se anulan las otras sesiones pendientes', async () => {
      const otra = tokenDe(await login());
      await enrolar();
      expect(
        (await enviar('POST', '/admin-api/auth/totp', otra, { codigo: codigo() })).statusCode,
      ).toBe(401);
    });

    it('con el TOTP activo no se puede enrolar otro (409)', async () => {
      await enrolar();
      const pendiente = tokenDe(await login());
      const respuesta = await enviar('POST', '/admin-api/auth/totp/enrolar', pendiente);
      expect(respuesta.statusCode).toBe(409);
      expect(respuesta.json<{ error: string }>().error).toBe('totp_ya_activo');
    });

    it('sin TOTP enrolado no se puede saltar al paso del código', async () => {
      const pendiente = tokenDe(await login());
      const respuesta = await enviar('POST', '/admin-api/auth/totp', pendiente, {
        codigo: '123456',
      });
      expect(respuesta.statusCode).toBe(409);
    });
  });

  // ─── Segundo paso ───

  describe('segundo paso', () => {
    it('acepta el código con ±30 s de desfase', async () => {
      await enrolar();
      ahora += 60_000; // el paso anterior no puede ser el que usó la activación
      const pendiente = tokenDe(await login());
      const respuesta = await enviar('POST', '/admin-api/auth/totp', pendiente, {
        codigo: codigo(-1),
      });
      expect(respuesta.statusCode).toBe(200);
      expect(admin.ultimoLoginAt).toEqual(new Date(ahora));
    });

    it('el mismo código no sirve dos veces (aunque siga en la ventana)', async () => {
      await enrolar();
      const primero = codigo();
      const a = await enviar('POST', '/admin-api/auth/totp', tokenDe(await login()), {
        codigo: primero,
      });
      expect(a.statusCode).toBe(200);
      const b = await enviar('POST', '/admin-api/auth/totp', tokenDe(await login()), {
        codigo: primero,
      });
      expect(b.statusCode).toBe(401);
    });

    it('un código de recuperación sirve una sola vez', async () => {
      const { codigos } = await enrolar();
      const usar = async (texto: string) =>
        enviar('POST', '/admin-api/auth/recuperacion', tokenDe(await login()), { codigo: texto });

      const primera = await usar(codigos[0]!.toLowerCase().replaceAll('-', ' '));
      expect(primera.statusCode).toBe(200);
      expect(primera.json()).toMatchObject({ codigosRestantes: 9 });
      expect(repositorio.auditoria.at(-1)).toMatchObject({
        accion: 'admin.login',
        despues: { metodo: 'codigo_recuperacion', codigosRestantes: 9 },
      });
      expect((await usar(codigos[0]!)).statusCode).toBe(401);
      expect((await usar('AAAA-AAAA-AAAA-AAAA')).statusCode).toBe(401);
      expect((await usar('no es un código')).statusCode).toBe(400);
    });

    it('una sesión pendiente se canjea una sola vez', async () => {
      await enrolar();
      const pendiente = tokenDe(await login());
      expect(
        (await enviar('POST', '/admin-api/auth/totp', pendiente, { codigo: codigo() })).statusCode,
      ).toBe(200);
      ahora += 30_000;
      const otra = await enviar('POST', '/admin-api/auth/totp', pendiente, { codigo: codigo() });
      expect(otra.statusCode).toBe(401);
    });

    it('la sesión pendiente vence a los 10 min', async () => {
      await enrolar();
      const pendiente = tokenDe(await login());
      ahora += VIGENCIA_PENDIENTE_MS;
      const respuesta = await enviar('POST', '/admin-api/auth/totp', pendiente, {
        codigo: codigo(),
      });
      expect(respuesta.statusCode).toBe(401);
    });

    it('400 si el código no tiene 6 dígitos (sin contar el intento)', async () => {
      await enrolar();
      const pendiente = tokenDe(await login());
      const respuesta = await enviar('POST', '/admin-api/auth/totp', pendiente, {
        codigo: '12345',
      });
      expect(respuesta.statusCode).toBe(400);
      expect(admin.failedAttempts).toBe(0);
    });
  });

  // ─── Sesiones ───

  describe('sesiones', () => {
    it('una sesión pendiente no abre rutas del admin, ni una completa el paso del código', async () => {
      await enrolar();
      const pendiente = tokenDe(await login());
      const ruta = await enviar('GET', '/admin-api/prueba', pendiente);
      expect(ruta.statusCode).toBe(401);
      expect(ruta.json<{ error: string }>().error).toBe('segundo_factor_pendiente');

      const completa = await entrar();
      const paso = await enviar('POST', '/admin-api/auth/totp', completa, { codigo: codigo() });
      expect(paso.statusCode).toBe(409);
    });

    it('toda ruta bajo /admin-api exige sesión aunque no lo declare; /api no', async () => {
      const sin = await enviar('GET', '/admin-api/prueba');
      expect(sin.statusCode).toBe(401);
      expect(sin.json()).toEqual({ error: 'no_autenticado', mensaje: 'Inicie sesión.' });
      expect((await enviar('GET', '/admin-api/prueba', 'x'.repeat(43))).statusCode).toBe(401);
      expect((await enviar('GET', '/admin-api')).statusCode).toBe(401);
      expect((await enviar('GET', '/api/prueba')).statusCode).toBe(200);
      expect((await enviar('GET', '/admin-apix')).statusCode).toBe(200);

      const { token } = await enrolar();
      const con = await enviar('GET', '/admin-api/prueba', token);
      expect(con.statusCode).toBe(200);
      expect(con.json()).toEqual({ nombre: 'Admin de prueba' });
    });

    it('vence tras 30 min sin actividad; la actividad la mantiene viva', async () => {
      const { token } = await enrolar();
      ahora += INACTIVIDAD_MS - 60_000;
      expect((await enviar('GET', '/admin-api/auth/sesion', token)).statusCode).toBe(200);
      ahora += INACTIVIDAD_MS - 60_000;
      expect((await enviar('GET', '/admin-api/auth/sesion', token)).statusCode).toBe(200);
      ahora += INACTIVIDAD_MS;
      expect((await enviar('GET', '/admin-api/auth/sesion', token)).statusCode).toBe(401);
      // Quedó revocada: volver a tiempo no la revive.
      expect([...repositorio.sesiones.values()].at(-1)!.revokedAt).not.toBeNull();
    });

    it('vence a las 8 h aunque haya actividad', async () => {
      const { token } = await enrolar();
      const inicio = ahora;
      while (ahora + 20 * 60_000 < inicio + VIGENCIA_MAXIMA_MS) {
        ahora += 20 * 60_000;
        expect((await enviar('GET', '/admin-api/auth/sesion', token)).statusCode).toBe(200);
      }
      ahora = inicio + VIGENCIA_MAXIMA_MS;
      expect((await enviar('GET', '/admin-api/auth/sesion', token)).statusCode).toBe(401);
    });

    it('desactivar la cuenta anula sus sesiones', async () => {
      const { token } = await enrolar();
      admin.activo = false;
      expect((await enviar('GET', '/admin-api/auth/sesion', token)).statusCode).toBe(401);
    });

    it('logout anula la sesión y borra la cookie', async () => {
      const { token } = await enrolar();
      const respuesta = await enviar('POST', '/admin-api/auth/logout', token);
      expect(respuesta.statusCode).toBe(204);
      expect(respuesta.headers['set-cookie']).toMatch(
        new RegExp(`^${NOMBRE_GALLETA}=; Path=/; Max-Age=0;`),
      );
      expect((await enviar('GET', '/admin-api/auth/sesion', token)).statusCode).toBe(401);
      expect(repositorio.auditoria.at(-1)).toMatchObject({ accion: 'admin.logout' });
    });

    it('logout con una sesión vencida o sin cookie igual borra la cookie', async () => {
      const { token } = await enrolar();
      ahora += VIGENCIA_MAXIMA_MS;
      for (const respuesta of [
        await enviar('POST', '/admin-api/auth/logout', token),
        await enviar('POST', '/admin-api/auth/logout'),
      ]) {
        expect(respuesta.statusCode).toBe(204);
        expect(respuesta.headers['set-cookie']).toMatch(/Max-Age=0;/);
      }
      expect(repositorio.auditoria.at(-1)?.accion).not.toBe('admin.logout');
    });

    it('logout también sirve con la sesión pendiente', async () => {
      const pendiente = tokenDe(await login());
      expect((await enviar('POST', '/admin-api/auth/logout', pendiente)).statusCode).toBe(204);
      expect((await enviar('POST', '/admin-api/auth/totp/enrolar', pendiente)).statusCode).toBe(
        401,
      );
    });

    it('logout-todas cierra las sesiones de la persona en todos los equipos', async () => {
      const { token: uno } = await enrolar();
      const dos = await entrar();
      const respuesta = await enviar('POST', '/admin-api/auth/logout-todas', dos);
      expect(respuesta.statusCode).toBe(204);
      expect((await enviar('GET', '/admin-api/auth/sesion', uno)).statusCode).toBe(401);
      expect((await enviar('GET', '/admin-api/auth/sesion', dos)).statusCode).toBe(401);
      expect(repositorio.auditoria.at(-1)).toMatchObject({
        accion: 'admin.logout_todas',
        despues: { sesionesCerradas: 2 },
      });
    });
  });

  // ─── CSRF (docs/03 §12) ───

  describe('CSRF', () => {
    /** Una solicitud armada a mano, con las cabeceras exactas que se indiquen. */
    function crudo(url: string, cabeceras: Record<string, string>, cuerpo: object = {}) {
      return app.inject({ method: 'POST', url, payload: cuerpo, headers: cabeceras });
    }

    it.each([
      ['sin Origin', {}],
      ['con otro Origin', { origin: 'https://otro.ejemplo.co' }],
      ['con barra final', { origin: `${ENTORNO_PRUEBA.ADMIN_ORIGEN}/` }],
      ['con Origin null', { origin: 'null' }],
      ['desde otro sitio', { origin: ENTORNO_PRUEBA.ADMIN_ORIGEN, 'sec-fetch-site': 'cross-site' }],
      [
        'desde un subdominio',
        { origin: ENTORNO_PRUEBA.ADMIN_ORIGEN, 'sec-fetch-site': 'same-site' },
      ],
    ])('el login %s se rechaza (403) sin tocar la cuenta', async (_caso, cabeceras) => {
      const respuesta = await crudo('/admin-api/auth/login', cabeceras, {
        correo: CORREO,
        contrasena: CONTRASENA,
      });
      expect(respuesta.statusCode).toBe(403);
      expect(respuesta.json()).toEqual({
        error: 'origen_invalido',
        mensaje: 'Solicitud rechazada.',
      });
      expect(respuesta.headers['set-cookie']).toBeUndefined();
      expect(admin.failedAttempts).toBe(0);
      expect(repositorio.auditoria).toEqual([]);
    });

    it('acepta el origen del panel con Sec-Fetch-Site same-origin', async () => {
      const respuesta = await crudo(
        '/admin-api/auth/login',
        { origin: ENTORNO_PRUEBA.ADMIN_ORIGEN, 'sec-fetch-site': 'same-origin' },
        { correo: CORREO, contrasena: CONTRASENA },
      );
      expect(respuesta.statusCode).toBe(200);
    });

    it('un cambio con sesión sin el token CSRF, o con el de otra sesión, se rechaza', async () => {
      const { token } = await enrolar();
      const otra = await entrar();
      const galleta = `${NOMBRE_GALLETA}=${token}`;
      const origin = ENTORNO_PRUEBA.ADMIN_ORIGEN;
      for (const cabeceras of [
        { origin, cookie: galleta },
        { origin, cookie: galleta, [CABECERA_CSRF]: tokenCsrf(otra) },
        { origin, cookie: galleta, [CABECERA_CSRF]: token },
        { origin, cookie: galleta, [CABECERA_CSRF]: tokenCsrf(token).slice(0, -1) },
      ]) {
        const respuesta = await crudo('/admin-api/auth/logout-todas', cabeceras);
        expect(respuesta.statusCode).toBe(403);
        expect(respuesta.json<{ error: string }>().error).toBe('csrf_invalido');
      }
      // Nada se cerró.
      expect((await enviar('GET', '/admin-api/auth/sesion', token)).statusCode).toBe(200);
      expect((await enviar('GET', '/admin-api/auth/sesion', otra)).statusCode).toBe(200);
    });

    it('un cambio con sesión y sin Origin se rechaza aunque traiga el token', async () => {
      const { token } = await enrolar();
      const respuesta = await crudo('/admin-api/auth/logout-todas', {
        cookie: `${NOMBRE_GALLETA}=${token}`,
        [CABECERA_CSRF]: tokenCsrf(token),
      });
      expect(respuesta.statusCode).toBe(403);
      expect(respuesta.json<{ error: string }>().error).toBe('origen_invalido');
    });

    it('la sesión pendiente también exige el token CSRF', async () => {
      const pendiente = tokenDe(await login());
      const respuesta = await crudo('/admin-api/auth/totp/enrolar', {
        origin: ENTORNO_PRUEBA.ADMIN_ORIGEN,
        cookie: `${NOMBRE_GALLETA}=${pendiente}`,
      });
      expect(respuesta.statusCode).toBe(403);
      expect(admin.totpSecretEnc).toBeNull();
    });

    it('el logout sin Origin se rechaza y no borra la cookie', async () => {
      const { token } = await enrolar();
      const respuesta = await crudo('/admin-api/auth/logout', {
        cookie: `${NOMBRE_GALLETA}=${token}`,
      });
      expect(respuesta.statusCode).toBe(403);
      expect(respuesta.headers['set-cookie']).toBeUndefined();
      expect((await enviar('GET', '/admin-api/auth/sesion', token)).statusCode).toBe(200);
    });

    it.each(['cross-site', 'same-site'])(
      'rechaza cualquier solicitud del admin con Sec-Fetch-Site %s, también las lecturas',
      async (sitio) => {
        const { token } = await enrolar();
        const lectura = await app.inject({
          method: 'GET',
          url: '/admin-api/auth/sesion',
          headers: { cookie: `${NOMBRE_GALLETA}=${token}`, 'sec-fetch-site': sitio },
        });
        expect(lectura.statusCode).toBe(403);
        expect(lectura.json<{ error: string }>().error).toBe('origen_invalido');
      },
    );

    it('un DELETE sin Origin se rechaza', async () => {
      const { token } = await enrolar();
      const respuesta = await app.inject({
        method: 'DELETE',
        url: '/admin-api/prueba',
        headers: { cookie: `${NOMBRE_GALLETA}=${token}`, [CABECERA_CSRF]: tokenCsrf(token) },
      });
      expect(respuesta.statusCode).toBe(403);
      expect(respuesta.json<{ error: string }>().error).toBe('origen_invalido');
      const conOrigen = await app.inject({
        method: 'DELETE',
        url: '/admin-api/prueba',
        headers: {
          origin: ENTORNO_PRUEBA.ADMIN_ORIGEN,
          cookie: `${NOMBRE_GALLETA}=${token}`,
          [CABECERA_CSRF]: tokenCsrf(token),
        },
      });
      expect(conOrigen.statusCode).toBe(204);
    });

    it('las lecturas no piden Origin ni token; fuera del admin no aplica', async () => {
      const { token } = await enrolar();
      const lectura = await app.inject({
        method: 'GET',
        url: '/admin-api/auth/sesion',
        headers: { cookie: `${NOMBRE_GALLETA}=${token}` },
      });
      expect(lectura.statusCode).toBe(200);
      expect((await crudo('/api/prueba', {})).statusCode).toBe(200);
    });
  });

  // ─── Reautenticación (docs/03 §2) ───

  /** Reautentica y devuelve el token NUEVO de la sesión (la reautenticación la rota). */
  async function reautenticada(token: string) {
    const respuesta = await enviar('POST', '/admin-api/auth/reautenticar', token, {
      contrasena: CONTRASENA,
      codigo: codigo(),
    });
    expect(respuesta.statusCode).toBe(200);
    ahora += 30_000; // el código usado ya no sirve
    return tokenDe(respuesta);
  }

  describe('reautenticación', () => {
    const reautenticar = (token: string, contrasena = CONTRASENA, codigoTotp = codigo()) =>
      enviar('POST', '/admin-api/auth/reautenticar', token, {
        contrasena,
        codigo: codigoTotp,
      });

    it('una acción sensible la exige; rota la sesión y sirve 5 minutos', async () => {
      const { token } = await enrolar();
      const sinReautenticar = await enviar('POST', '/admin-api/prueba/sensible', token);
      expect(sinReautenticar.statusCode).toBe(403);
      expect(sinReautenticar.json<{ error: string }>().error).toBe('reautenticacion_requerida');

      const expiraAntes = [...repositorio.sesiones.values()].find((x) => !x.revokedAt)!.expiresAt;
      const respuesta = await reautenticar(token);
      expect(respuesta.statusCode).toBe(200);
      const nuevo = tokenDe(respuesta);
      expect(nuevo).not.toBe(token);
      const hasta = new Date(ahora + VIGENCIA_REAUTENTICACION_MS).toISOString();
      expect(respuesta.json()).toEqual({ csrf: tokenCsrf(nuevo), reautenticacionHasta: hasta });
      // La cookie nueva vence cuando vencía la anterior (8 h desde el ingreso, no desde ahora).
      expect(respuesta.headers['set-cookie']).toContain(
        `Max-Age=${Math.floor((expiraAntes.getTime() - ahora) / 1000)};`,
      );
      expect(repositorio.auditoria.at(-1)).toMatchObject({ accion: 'admin.reautenticacion' });

      // La copia vieja de la cookie ya no sirve.
      expect((await enviar('GET', '/admin-api/auth/sesion', token)).statusCode).toBe(401);
      expect((await enviar('GET', '/admin-api/auth/sesion', nuevo)).json()).toMatchObject({
        reautenticacionHasta: hasta,
      });
      expect((await enviar('POST', '/admin-api/prueba/sensible', nuevo)).statusCode).toBe(200);

      ahora += VIGENCIA_REAUTENTICACION_MS - 1000;
      expect((await enviar('POST', '/admin-api/prueba/sensible', nuevo)).statusCode).toBe(200);
      ahora += 1000;
      expect((await enviar('POST', '/admin-api/prueba/sensible', nuevo)).statusCode).toBe(403);
      expect((await enviar('GET', '/admin-api/auth/sesion', nuevo)).json()).toMatchObject({
        reautenticacionHasta: null,
      });
    });

    it('vale solo para la sesión en que se hizo', async () => {
      const { token } = await enrolar();
      const otra = await entrar();
      await reautenticada(token);
      expect((await enviar('POST', '/admin-api/prueba/sensible', otra)).statusCode).toBe(403);
    });

    it('con la contraseña errada falla sin gastar el código TOTP', async () => {
      const { token } = await enrolar();
      const respuesta = await reautenticar(token, 'otra contraseña cualquiera');
      expect(respuesta.statusCode).toBe(401);
      expect(respuesta.json()).toEqual({
        error: 'credenciales_invalidas',
        mensaje: MENSAJE_CREDENCIALES,
      });
      expect(repositorio.auditoria.at(-1)).toMatchObject({
        accion: 'admin.login_fallido',
        despues: { motivo: 'reautenticacion_contrasena', intento: 1, bloqueada: false },
      });
      // El mismo código sigue sirviendo con la contraseña correcta, y el contador vuelve a 0.
      expect((await reautenticar(token)).statusCode).toBe(200);
      expect(admin.failedAttempts).toBe(0);
    });

    it('con el código errado o ya usado falla', async () => {
      const { token } = await enrolar();
      const malo = String((Number(codigo()) + 1) % 1_000_000).padStart(6, '0');
      expect((await reautenticar(token, CONTRASENA, malo)).statusCode).toBe(401);
      expect(repositorio.auditoria.at(-1)).toMatchObject({
        despues: { motivo: 'reautenticacion_totp' },
      });
      const respuesta = await reautenticar(token);
      expect(respuesta.statusCode).toBe(200);
      // El mismo código no sirve dos veces.
      expect((await reautenticar(tokenDe(respuesta))).statusCode).toBe(401);
    });

    it('no acepta un código de recuperación', async () => {
      const { token, codigos } = await enrolar();
      expect((await reautenticar(token, CONTRASENA, codigos[0])).statusCode).toBe(400);
    });

    it('5 fallos propios bloquean la cuenta y cierran la sesión con que se intentó', async () => {
      const { token } = await enrolar();
      for (let i = 1; i <= 5; i++) {
        expect((await reautenticar(token, `contraseña errada número ${i}`)).statusCode).toBe(401);
      }
      expect(admin.lockedUntil).not.toBeNull();
      expect((await enviar('GET', '/admin-api/auth/sesion', token)).statusCode).toBe(401);
      expect(repositorio.auditoria.at(-1)).toMatchObject({
        despues: { motivo: 'reautenticacion_contrasena', intento: 5, bloqueada: true },
      });
    });

    it('si alguien bloqueó la cuenta desde el login, responde 403 sin cerrar la sesión', async () => {
      const { token } = await enrolar();
      for (let i = 1; i <= 5; i++) await login(`intento ajeno número ${i}`);
      expect(admin.lockedUntil).not.toBeNull();
      const respuesta = await reautenticar(token);
      expect(respuesta.statusCode).toBe(403);
      expect(respuesta.json<{ error: string }>().error).toBe('cuenta_bloqueada');
      expect(repositorio.auditoria.at(-1)).toMatchObject({ accion: 'admin.acceso_bloqueado' });
      // La dueña sigue trabajando con su sesión.
      expect((await enviar('GET', '/admin-api/auth/sesion', token)).statusCode).toBe(200);
    });

    it('exige la sesión completa', async () => {
      const pendiente = tokenDe(await login());
      const respuesta = await enviar('POST', '/admin-api/auth/reautenticar', pendiente, {
        contrasena: CONTRASENA,
        codigo: '123456',
      });
      expect(respuesta.statusCode).toBe(401);
      expect(respuesta.json<{ error: string }>().error).toBe('segundo_factor_pendiente');
    });
  });

  // ─── La cuenta propia ───

  describe('cuenta propia', () => {
    const NUEVA = 'otra frase larga para el admin';
    const cambiar = (token: string, nueva = NUEVA, actual = CONTRASENA) =>
      enviar('POST', '/admin-api/cuenta/contrasena', token, { actual, nueva });

    it('cambiar la contraseña exige reautenticación', async () => {
      const { token } = await enrolar();
      const respuesta = await cambiar(token);
      expect(respuesta.statusCode).toBe(403);
      expect(respuesta.json<{ error: string }>().error).toBe('reautenticacion_requerida');
    });

    it('cambia la contraseña y cierra las demás sesiones, no esta', async () => {
      const { token: primera } = await enrolar();
      const token = await reautenticada(primera);
      const segunda = await entrar();
      const pendiente = tokenDe(await login());

      expect((await cambiar(token)).statusCode).toBe(204);
      expect((await enviar('GET', '/admin-api/auth/sesion', token)).statusCode).toBe(200);
      expect((await enviar('GET', '/admin-api/auth/sesion', segunda)).statusCode).toBe(401);
      expect(
        (await enviar('POST', '/admin-api/auth/totp', pendiente, { codigo: codigo() })).statusCode,
      ).toBe(401);
      expect(repositorio.auditoria.at(-1)).toMatchObject({
        accion: 'admin.contrasena_cambiada',
        despues: { sesionesCerradas: 2 },
      });

      expect((await login()).statusCode).toBe(401);
      expect((await login(NUEVA)).statusCode).toBe(200);
    });

    it('con la contraseña actual errada no cambia y cuenta como fallo', async () => {
      const token = await reautenticada((await enrolar()).token);
      const respuesta = await cambiar(token, NUEVA, 'no es la actual de nadie');
      expect(respuesta.statusCode).toBe(401);
      expect(admin.failedAttempts).toBe(1);
      expect(repositorio.auditoria.at(-1)).toMatchObject({
        despues: { motivo: 'cambio_contrasena', intento: 1 },
      });
      expect((await login()).statusCode).toBe(200);
    });

    it('una reautenticación sirve para una sola acción de credenciales', async () => {
      const token = await reautenticada((await enrolar()).token);
      expect((await cambiar(token)).statusCode).toBe(204);
      // Contraseña nueva y códigos nuevos con la misma reautenticación: no.
      const codigos = await enviar('POST', '/admin-api/cuenta/codigos-recuperacion', token);
      expect(codigos.statusCode).toBe(403);
      expect(codigos.json<{ error: string }>().error).toBe('reautenticacion_requerida');
      expect((await cambiar(token, 'una tercera frase larga', NUEVA)).statusCode).toBe(403);
    });

    it.each([
      ['corta', 'once letras'],
      ['de 11 caracteres con emojis', '😀😀😀😀😀😀😀😀😀😀😀'],
      ['muy larga', 'x'.repeat(257)],
    ])('rechaza una contraseña %s', async (_caso, nueva) => {
      const token = await reautenticada((await enrolar()).token);
      expect((await cambiar(token, nueva)).statusCode).toBe(400);
    });

    it('acepta 12 caracteres aunque sean emojis', async () => {
      const token = await reautenticada((await enrolar()).token);
      expect((await cambiar(token, '😀'.repeat(12))).statusCode).toBe(204);
    });

    it('rechaza la misma contraseña', async () => {
      const token = await reautenticada((await enrolar()).token);
      const respuesta = await cambiar(token, CONTRASENA);
      expect(respuesta.statusCode).toBe(400);
      expect(respuesta.json<{ error: string }>().error).toBe('contrasena_repetida');
    });

    it('regenera los códigos de recuperación: los anteriores dejan de servir', async () => {
      const { token: primera, codigos: anteriores } = await enrolar();
      const token = await reautenticada(primera);
      const respuesta = await enviar('POST', '/admin-api/cuenta/codigos-recuperacion', token);
      expect(respuesta.statusCode).toBe(200);
      const { codigosRecuperacion } = respuesta.json<{ codigosRecuperacion: string[] }>();
      expect(codigosRecuperacion).toHaveLength(10);
      expect(codigosRecuperacion).not.toContain(anteriores[0]);
      expect(repositorio.auditoria.at(-1)).toMatchObject({ accion: 'admin.codigos_regenerados' });

      const viejo = await enviar('POST', '/admin-api/auth/recuperacion', tokenDe(await login()), {
        codigo: anteriores[0],
      });
      expect(viejo.statusCode).toBe(401);
      const nuevo = await enviar('POST', '/admin-api/auth/recuperacion', tokenDe(await login()), {
        codigo: codigosRecuperacion[0],
      });
      expect(nuevo.statusCode).toBe(200);
    });

    it('regenerar los códigos exige reautenticación', async () => {
      const { token } = await enrolar();
      const respuesta = await enviar('POST', '/admin-api/cuenta/codigos-recuperacion', token);
      expect(respuesta.statusCode).toBe(403);
    });
  });

  // ─── Auditoría (la ruta; el SQL se prueba con PostgreSQL) ───

  describe('consulta de la auditoría', () => {
    it('exige la sesión completa y valida los filtros', async () => {
      expect((await enviar('GET', '/admin-api/auditoria')).statusCode).toBe(401);
      const { token } = await enrolar();
      const respuesta = await enviar('GET', '/admin-api/auditoria?limite=5', token);
      expect(respuesta.statusCode).toBe(200);
      expect(respuesta.json()).toEqual({ filas: [], siguiente: null });
      const repetido = await enviar(
        'GET',
        '/admin-api/auditoria?accion=admin.login&accion=admin.logout',
        token,
      );
      expect(repetido.statusCode).toBe(400);
    });
  });
});
