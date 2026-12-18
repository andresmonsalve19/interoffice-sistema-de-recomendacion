import { crearClientePrisma, type ClientePrisma } from '@interoffice/db';
import { afterAll, describe, expect, it } from 'vitest';
import { conPuntosDeGuardado } from '../pruebas/puntos-de-guardado.prueba.js';
import { debeLeer, leerCostosProveedores, vueltaDeCostos } from './costos-proveedores.js';
import { ErrorProveedor } from './lectores.js';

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

  it('reemplaza solo los días que llegaron y anota desde y hasta qué día hay datos', () =>
    enTransaccion(async (bd) => {
      await bd.costoProveedor.deleteMany({ where: { proveedor: 'OPENAI' } });
      await bd.lecturaCosto.deleteMany({});
      // Los días que no llegaron se quedan (una respuesta parcial no borra días buenos).
      const fijo = (d: string) => ({
        proveedor: 'OPENAI' as const,
        dia: new Date(d),
        monto: '9',
        moneda: 'USD',
        leidoAt: ahora,
      });
      await bd.costoProveedor.createMany({
        data: [
          fijo('2026-12-15'),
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
        ['2026-12-10', '9'],
        ['2026-12-15', '1.5'],
        ['2026-12-16', '2.25'],
        ['2026-12-17', '0.1'],
      ]);
      const lectura = await bd.lecturaCosto.findUniqueOrThrow({ where: { proveedor: 'OPENAI' } });
      expect(lectura.datosHasta?.toISOString().slice(0, 10)).toBe('2026-12-16');
      expect(lectura.cubreDesde?.toISOString().slice(0, 10)).toBe('2026-12-15');
      expect(lectura.error).toBeNull();

      // Una lectura vacía no borra nada ni mueve las fechas.
      await leerCostosProveedores(bd, { OPENAI: () => Promise.resolve([]) }, ahora);
      expect(await bd.costoProveedor.count({ where: { proveedor: 'OPENAI' } })).toBe(5);
      const despues = await bd.lecturaCosto.findUniqueOrThrow({ where: { proveedor: 'OPENAI' } });
      expect(despues.datosHasta?.toISOString().slice(0, 10)).toBe('2026-12-16');
      expect(despues.cubreDesde?.toISOString().slice(0, 10)).toBe('2026-12-15');
    }));

  it('si un proveedor falla, los demás se guardan y queda el tipo del error, sin el mensaje', () =>
    enTransaccion(async (bd) => {
      await bd.costoProveedor.deleteMany({ where: { proveedor: { in: ['ANTHROPIC', 'GOOGLE'] } } });
      const r = await leerCostosProveedores(
        bd,
        {
          ANTHROPIC: () =>
            Promise.reject(new ErrorProveedor('HTTP_401', 'Anthropic respondió 401.')),
          GOOGLE: () =>
            Promise.resolve([
              { dia: '2026-12-16', servicio: 'Vertex AI', monto: '1200', moneda: 'COP' },
              { dia: '2026-12-16', servicio: 'BigQuery', monto: '3', moneda: 'COP' },
            ]),
        },
        ahora,
      );
      expect(r).toEqual([
        { proveedor: 'ANTHROPIC', estado: 'ERROR', error: 'HTTP_401' },
        { proveedor: 'GOOGLE', estado: 'LEIDO', filas: 2 },
      ]);
      const fallo = await bd.lecturaCosto.findUniqueOrThrow({ where: { proveedor: 'ANTHROPIC' } });
      expect(fallo).toMatchObject({ error: 'HTTP_401', errorAt: ahora });
      expect(await bd.costoProveedor.count({ where: { proveedor: 'GOOGLE' } })).toBe(2);
    }));

  it('la vuelta lee solo a quien tiene credencial y le toca; un sobre que no abre queda como error', () =>
    enTransaccion(async (bd) => {
      await bd.credencialCosto.deleteMany({});
      await bd.lecturaCosto.deleteMany({});
      await bd.credencialCosto.createMany({
        data: [
          { proveedor: 'OPENAI', sobre: 'sobre-openai', ultimos4: 'abcd' },
          { proveedor: 'ANTHROPIC', sobre: 'sobre-roto', ultimos4: 'wxyz' },
        ],
      });
      const leidos: string[] = [];
      const r = await vueltaDeCostos(
        bd,
        (proveedor, sobre) => {
          if (sobre === 'sobre-roto') throw new Error('otra llave');
          return `clave-${proveedor}`;
        },
        (proveedor, { texto }) =>
          () => {
            leidos.push(`${proveedor}:${texto}`);
            return Promise.resolve([
              { dia: '2026-12-16', servicio: '', monto: '1', moneda: 'USD' },
            ]);
          },
        ahora,
      );
      expect(leidos).toEqual(['OPENAI:clave-OPENAI']);
      expect(r).toEqual([
        { proveedor: 'OPENAI', estado: 'LEIDO', filas: 1 },
        { proveedor: 'ANTHROPIC', estado: 'ERROR', error: 'CredencialIlegible' },
      ]);
      // Recién leídos: la vuelta siguiente no llama a nadie, salvo que lo pidan.
      const otra = await vueltaDeCostos(
        bd,
        () => 'x',
        () => () => Promise.resolve([]),
        ahora,
      );
      expect(otra).toEqual([]);
      await bd.lecturaCosto.update({
        where: { proveedor: 'OPENAI' },
        data: { pedidoAt: new Date(ahora.getTime() + 1000) },
      });
      const pedida = await vueltaDeCostos(
        bd,
        () => 'x',
        () => () => Promise.resolve([]),
        new Date(ahora.getTime() + 2000),
      );
      expect(pedida.map((x) => x.proveedor)).toEqual(['OPENAI']);
    }));
});

describe('debeLeer', () => {
  const ahora = new Date('2026-12-17T12:00:00Z');
  const hace = (h: number) => new Date(ahora.getTime() - h * 3_600_000);
  it('nunca leído, cada 6 horas o cuando el panel lo pide', () => {
    expect(debeLeer(null, ahora)).toBe(true);
    expect(debeLeer({ leidoAt: hace(1), errorAt: null, pedidoAt: null }, ahora)).toBe(false);
    expect(debeLeer({ leidoAt: hace(7), errorAt: null, pedidoAt: null }, ahora)).toBe(true);
    expect(debeLeer({ leidoAt: hace(7), errorAt: hace(1), pedidoAt: null }, ahora)).toBe(false);
    expect(debeLeer({ leidoAt: hace(2), errorAt: null, pedidoAt: hace(1) }, ahora)).toBe(true);
    expect(debeLeer({ leidoAt: hace(1), errorAt: null, pedidoAt: hace(2) }, ahora)).toBe(false);
  });
});
