import { afterAll, describe, expect, it } from 'vitest';
import { ENTORNO_PRUEBA } from '../entorno.prueba.js';
import { clientePruebas, conApp, conBd, TOPE_E2E } from '../pruebas/app-bd.prueba.js';
import { hashContrasena } from './contrasenas.js';

/**
 * Los límites del login del admin con el limitador de PostgreSQL (`RateLimitHit`). El detalle
 * de cada regla se prueba en auth-admin.test.ts, con un limitador en memoria.
 */
describe.skipIf(!conBd)('Login del admin contra la BD', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  const CORREO = 'e2e@ejemplo.co';
  const CONTRASENA = 'una contraseña de prueba bastante larga';

  it('cuenta los fallos por cuenta y conexión, sin guardar el correo ni la IP', async () => {
    await conApp(prisma, async ({ app, bd, adminId }) => {
      await bd.adminUser.update({
        where: { id: adminId },
        data: { passwordHash: await hashContrasena(CONTRASENA) },
      });
      const login = (contrasena: string, ip = '203.0.113.7') =>
        app.inject({
          method: 'POST',
          url: '/admin-api/auth/login',
          remoteAddress: ip,
          headers: { origin: ENTORNO_PRUEBA.ADMIN_ORIGEN },
          payload: { correo: CORREO, contrasena, turnstile: 'token' },
        });

      for (let i = 1; i <= 5; i++) expect((await login('mala')).statusCode).toBe(401);
      expect((await login(CONTRASENA)).statusCode).toBe(429);
      const desdeOtra = await login(CONTRASENA, '198.51.100.20');
      expect(desdeOtra.statusCode).toBe(200);
      expect(desdeOtra.json()).toMatchObject({ siguientePaso: 'totp' });

      const claves = (await bd.rateLimitHit.findMany({ select: { clave: true } })).map(
        (fila) => fila.clave,
      );
      // 7 intentos de conexión, 5 fallos en cada regla de la cuenta (el correcto se liberó) y
      // el aviso de bloqueo del intento 6, que quedó en la auditoría una vez.
      expect(claves).toHaveLength(7 + 5 + 5 + 1);
      expect(
        await bd.auditLog.count({
          where: { entidadId: adminId, accion: 'admin.acceso_bloqueado' },
        }),
      ).toBe(1);
      const texto = claves.join(' ');
      expect(texto).not.toContain('ejemplo.co');
      expect(texto).not.toContain('203.0.113');
      const cuenta = await bd.adminUser.findUniqueOrThrow({
        where: { id: adminId },
        select: { failedAttempts: true, lockedUntil: true },
      });
      expect(cuenta).toEqual({ failedAttempts: 0, lockedUntil: null });
    });
  });
});
