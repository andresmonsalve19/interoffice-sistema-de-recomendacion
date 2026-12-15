import { randomUUID } from 'node:crypto';
import { crearClientePrisma } from '@interoffice/db';
import { afterAll, describe, expect, it } from 'vitest';
import { REGLAS_LOGIN } from '../auth-admin/limites.js';
import { conBd } from '../pruebas/app-bd.prueba.js';
import { Huellas } from './huellas.js';
import { ErrorLimite, Limitador } from './limitador.js';

/**
 * Ráfagas contra el limitador de PostgreSQL. Sin la transacción de `conApp`: con una sola
 * conexión las solicitudes no correrían a la vez. Cada prueba usa claves propias y las borra.
 */
describe.skipIf(!conBd)('Limitador contra la BD: solicitudes simultáneas', () => {
  const prisma = crearClientePrisma(process.env['DATABASE_URL'] ?? '', { maxConexiones: 10 });
  const huellas = new Huellas(Buffer.alloc(32, 7));
  const limitador = new Limitador(prisma, () => Date.now(), huellas);
  const claves: string[] = [];
  /**
   * Las del login del admin con otro nombre: las claves de este archivo quedan confirmadas un
   * momento, y `admin desbloquear` (consola.integracion.test.ts) borra las de esas reglas.
   */
  const porCuentaIp = { ...REGLAS_LOGIN.falloCuentaIp, nombre: 'prueba-rafaga-cuenta-ip' };
  const porCuenta = { ...REGLAS_LOGIN.falloCuenta, nombre: 'prueba-rafaga-cuenta' };

  afterAll(async () => {
    await prisma.rateLimitHit.deleteMany({ where: { clave: { in: claves } } });
    await prisma.$disconnect();
  });

  it('10 contraseñas erradas a la vez con la misma cuenta y conexión: pasan 5', async () => {
    const correo = `rafaga-${randomUUID()}@ejemplo.co`;
    const entradas = [
      { regla: porCuentaIp, valor: `${correo}|203.0.113.7` },
      { regla: porCuenta, valor: correo },
    ];
    claves.push(...entradas.map((e) => huellas.limite(e.regla.nombre, e.valor)));

    const resultados = await Promise.allSettled(
      Array.from({ length: 10 }, () => limitador.consumir(entradas)),
    );

    const aceptados = resultados.filter((r) => r.status === 'fulfilled');
    const rechazados = resultados.flatMap((r): unknown[] =>
      r.status === 'rejected' ? [r.reason] : [],
    );
    expect(aceptados).toHaveLength(5);
    expect(rechazados).toHaveLength(5);
    for (const error of rechazados) {
      expect(error).toBeInstanceOf(ErrorLimite);
      expect((error as ErrorLimite).regla).toBe(porCuentaIp.nombre);
    }
    // Todo o nada: cada intento aceptado anotó en las dos reglas, y ningún rechazado anotó.
    for (const clave of claves) {
      expect(await prisma.rateLimitHit.count({ where: { clave } })).toBe(5);
    }
  });
});
