import { crearClientePrisma, type ClientePrisma } from '@interoffice/db';
import { afterAll, describe, expect, it } from 'vitest';
import { conPuntosDeGuardado } from '../pruebas/puntos-de-guardado.prueba.js';
import { leerCostosProveedores } from './costos-proveedores.js';

/** El gasto real de la IA contra PostgreSQL real (PRUEBAS_BD=1), en una transacción que se deshace. */
const conBd = process.env['PRUEBAS_BD'] === '1' && !!process.env['DATABASE_URL'];

class Deshacer extends Error {}

describe.skipIf(!conBd)('gasto real de la IA contra la BD', { timeout: 30_000 }, () => {
  const prisma = crearClientePrisma(process.env['DATABASE_URL'] ?? '', { maxConexiones: 2 });
  afterAll(() => prisma.$disconnect());

  async function enTransaccion(prueba: (bd: ClientePrisma) => Promise<void>) {
    await prisma
      .$transaction(async (tx) => {
        await prueba(conPuntosDeGuardado(tx as unknown as ClientePrisma));
        throw new Deshacer();
      })
      .catch((error: unknown) => {
        if (!(error instanceof Deshacer)) throw error;
      });
  }

  const ahora = new Date('2026-12-17T12:00:00Z');

  it('reemplaza el rango leído, deja lo anterior y anota hasta qué día hay datos', () =>
    enTransaccion(async (bd) => {
      await bd.costoProveedor.deleteMany({ where: { proveedor: 'OPENAI' } });
      // Uno viejo (fuera del rango) se queda; uno del rango que ya no viene se va.
      await bd.costoProveedor.createMany({
        data: [
          {
            proveedor: 'OPENAI',
            dia: new Date('2026-10-01'),
            monto: '9',
            moneda: 'USD',
            leidoAt: ahora,
          },
          {
            proveedor: 'OPENAI',
            dia: new Date('2026-12-10'),
            monto: '9',
            moneda: 'USD',
            leidoAt: ahora,
          },
        ],
      });
      const r = await leerCostosProveedores(
        bd,
        {
          OPENAI: () =>
            Promise.resolve([
              { dia: '2026-12-15', servicio: '', monto: '1.500000', moneda: 'USD' },
              { dia: '2026-12-16', servicio: '', monto: '2.250000', moneda: 'USD' },
              { dia: '2026-12-17', servicio: '', monto: '0.100000', moneda: 'USD' },
            ]),
        },
        ahora,
      );
      expect(r).toEqual([{ proveedor: 'OPENAI', estado: 'LEIDO', filas: 3 }]);
      const filas = await bd.costoProveedor.findMany({
        where: { proveedor: 'OPENAI' },
        orderBy: { dia: 'asc' },
        select: { dia: true, monto: true },
      });
      expect(filas.map((f) => [f.dia.toISOString().slice(0, 10), f.monto.toString()])).toEqual([
        ['2026-10-01', '9'],
        ['2026-12-15', '1.5'],
        ['2026-12-16', '2.25'],
        ['2026-12-17', '0.1'],
      ]);
      const lectura = await bd.lecturaCosto.findUniqueOrThrow({ where: { proveedor: 'OPENAI' } });
      expect(lectura.datosHasta?.toISOString().slice(0, 10)).toBe('2026-12-16');
      expect(lectura.error).toBeNull();
    }));

  it('si un proveedor falla, los demás se guardan y queda el tipo del error, sin el mensaje', () =>
    enTransaccion(async (bd) => {
      await bd.costoProveedor.deleteMany({ where: { proveedor: { in: ['ANTHROPIC', 'GOOGLE'] } } });
      const r = await leerCostosProveedores(
        bd,
        {
          ANTHROPIC: () => Promise.reject(new TypeError('clave secreta de prueba')),
          GOOGLE: () =>
            Promise.resolve([
              { dia: '2026-12-16', servicio: 'Vertex AI', monto: '1200', moneda: 'COP' },
              { dia: '2026-12-16', servicio: 'BigQuery', monto: '3', moneda: 'COP' },
            ]),
        },
        ahora,
      );
      expect(r).toEqual([
        { proveedor: 'ANTHROPIC', estado: 'ERROR', error: 'TypeError' },
        { proveedor: 'GOOGLE', estado: 'LEIDO', filas: 2 },
      ]);
      const fallo = await bd.lecturaCosto.findUniqueOrThrow({ where: { proveedor: 'ANTHROPIC' } });
      expect(fallo).toMatchObject({ error: 'TypeError', errorAt: ahora });
      expect(await bd.costoProveedor.count({ where: { proveedor: 'GOOGLE' } })).toBe(2);
    }));
});
