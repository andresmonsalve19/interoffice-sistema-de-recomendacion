import { crearClientePrisma } from '@interoffice/db';
import { afterAll, describe, expect, it } from 'vitest';
import { AuditoriaService, type ConsultasAuditoria } from './auditoria.service.js';

/** Como las demás integraciones: PRUEBAS_BD=1 y una transacción que se deshace. */
const conBd = process.env['PRUEBAS_BD'] === '1' && !!process.env['DATABASE_URL'];

class Deshacer extends Error {}

describe.skipIf(!conBd)('AuditoriaService contra la BD (rol de la aplicación)', () => {
  const prisma = crearClientePrisma(process.env['DATABASE_URL'] ?? '', { maxConexiones: 1 });
  afterAll(() => prisma.$disconnect());

  async function enTransaccion(
    prueba: (servicio: AuditoriaService, tx: ConsultasAuditoria, adminId: string) => Promise<void>,
  ) {
    await expect(
      prisma.$transaction(async (tx) => {
        const admin = await tx.adminUser.create({
          data: {
            email: 'auditoria-integracion@ejemplo.co',
            nombre: 'Auditora',
            passwordHash: 'x',
          },
          select: { id: true },
        });
        await prueba(new AuditoriaService(tx), tx, admin.id);
        throw new Deshacer();
      }),
    ).rejects.toBeInstanceOf(Deshacer);
  }

  it('guarda el antes y el después filtrados y los lista con el actor', async () => {
    await enTransaccion(async (servicio, _tx, adminId) => {
      await servicio.registrarCambio({
        actorId: adminId,
        accion: 'admin.editado',
        entidad: 'AdminUser',
        entidadId: adminId,
        antes: { nombre: 'Auditora', email: 'auditoria-integracion@ejemplo.co' },
        despues: { nombre: 'Auditora Jefe', passwordHash: 'no debe quedar' },
        ip: '127.0.0.1',
      });
      const { filas, siguiente } = await servicio.listar({ actorId: adminId, limite: 10 });
      expect(siguiente).toBeNull();
      expect(filas).toEqual([
        {
          id: expect.any(String) as string,
          fecha: expect.any(Date) as Date,
          accion: 'admin.editado',
          entidad: 'AdminUser',
          entidadId: adminId,
          actor: { id: adminId, nombre: 'Auditora' },
          antes: { nombre: 'Auditora' },
          despues: { nombre: 'Auditora Jefe' },
          ip: '127.0.0.1',
        },
      ]);
    });
  });

  it('al crear no guarda `antes`; al borrar no guarda `despues`', async () => {
    await enTransaccion(async (servicio, tx, adminId) => {
      const base = {
        actorId: adminId,
        entidad: 'AdminUser',
        entidadId: adminId,
        ip: null,
      } as const;
      await servicio.registrarCambio({
        ...base,
        accion: 'x.creado',
        antes: null,
        despues: { activo: true },
      });
      await servicio.registrarCambio({
        ...base,
        accion: 'x.borrado',
        antes: { activo: true },
        despues: null,
      });
      const filas = await tx.auditLog.findMany({
        where: { actorId: adminId },
        orderBy: { accion: 'asc' },
        select: { accion: true, antes: true, despues: true },
      });
      expect(filas).toEqual([
        { accion: 'x.borrado', antes: { activo: true }, despues: null },
        { accion: 'x.creado', antes: null, despues: { activo: true } },
      ]);
    });
  });

  it('pagina sin repetir ni saltar filas y filtra por acción y fecha', async () => {
    await enTransaccion(async (servicio, _tx, adminId) => {
      for (let i = 0; i < 5; i++) {
        await servicio.registrarCambio({
          actorId: adminId,
          accion: i % 2 ? 'prueba.impar' : 'prueba.par',
          entidad: 'AdminUser',
          entidadId: String(i),
          antes: null,
          despues: null,
          ip: null,
        });
      }
      const vistos: string[] = [];
      let despuesDe;
      do {
        const pagina = await servicio.listar({ actorId: adminId, limite: 2, despuesDe });
        expect(pagina.filas.length).toBeLessThanOrEqual(2);
        vistos.push(...pagina.filas.map((f) => f.entidadId ?? ''));
        despuesDe = pagina.siguiente ?? undefined;
      } while (despuesDe);
      expect(vistos.toSorted()).toEqual(['0', '1', '2', '3', '4']);

      const pares = await servicio.listar({ actorId: adminId, accion: 'prueba.par', limite: 10 });
      expect(pares.filas.map((f) => f.entidadId).toSorted()).toEqual(['0', '2', '4']);

      const futuro = new Date(Date.now() + 3_600_000);
      expect(
        (await servicio.listar({ actorId: adminId, desde: futuro, limite: 10 })).filas,
      ).toEqual([]);
      expect(
        (await servicio.listar({ actorId: adminId, hasta: futuro, limite: 10 })).filas,
      ).toHaveLength(5);
    });
  });
});
