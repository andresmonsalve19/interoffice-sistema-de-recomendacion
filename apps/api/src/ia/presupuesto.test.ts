import { Prisma, type ClientePrisma } from '@interoffice/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PresupuestoService } from './presupuesto.service.js';

interface Config {
  topeMensualUsd: number;
  accionAlTope: 'BLOQUEAR' | 'DEGRADAR';
  proveedorEconomico?: 'OPENAI' | null;
  modeloEconomico?: string | null;
}

/** Una BD falsa: el presupuesto y la suma del mes, con lo que se pidió. */
function armar(opciones: {
  config: Config | null;
  gastado?: number | (() => Promise<number>);
  ahora?: Date;
  vigenciaMs?: number;
}) {
  const sumas: { gte: Date; lt: Date }[] = [];
  const bd = {
    budgetConfig: {
      findUnique: vi.fn(() =>
        Promise.resolve(
          opciones.config && {
            proveedorEconomico: null,
            modeloEconomico: null,
            ...opciones.config,
            topeMensualUsd: new Prisma.Decimal(opciones.config.topeMensualUsd),
          },
        ),
      ),
    },
    usageEvent: {
      aggregate: vi.fn(async (args: { where: { createdAt: { gte: Date; lt: Date } } }) => {
        sumas.push(args.where.createdAt);
        const gastado =
          typeof opciones.gastado === 'function'
            ? await opciones.gastado()
            : (opciones.gastado ?? 0);
        return { _sum: { costoUsd: new Prisma.Decimal(gastado) } };
      }),
    },
  };
  const servicio = new PresupuestoService(bd as unknown as ClientePrisma, {
    ahora: () => opciones.ahora ?? new Date('2026-12-13T15:00:00Z'),
    vigenciaMs: opciones.vigenciaMs ?? 10_000,
  });
  return { servicio, bd, sumas };
}

const ECONOMICO = { proveedorEconomico: 'OPENAI' as const, modeloEconomico: 'gpt-barato' };

describe('PresupuestoService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-13T15:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sin presupuesto guardado no hay tope', async () => {
    const { servicio, bd } = armar({ config: null, gastado: 1_000 });
    expect(await servicio.estado()).toEqual({ alcanzado: false });
    expect(await servicio.detenida()).toBe(false);
    expect(bd.usageEvent.aggregate).not.toHaveBeenCalled();
  });

  it('por debajo del tope sigue; justo en el tope se detiene con BLOQUEAR', async () => {
    const debajo = armar({
      config: { topeMensualUsd: 10, accionAlTope: 'BLOQUEAR' },
      gastado: 9.99,
    });
    expect(await debajo.servicio.estado()).toEqual({ alcanzado: false });
    const justo = armar({ config: { topeMensualUsd: 10, accionAlTope: 'BLOQUEAR' }, gastado: 10 });
    expect(await justo.servicio.estado()).toEqual({
      alcanzado: true,
      accion: 'BLOQUEAR',
      motivo: 'TOPE',
    });
    expect(await justo.servicio.detenida()).toBe(true);
  });

  it('con DEGRADAR pasa al modelo económico y se detiene si no hay uno', async () => {
    const con = armar({
      config: { topeMensualUsd: 10, accionAlTope: 'DEGRADAR', ...ECONOMICO },
      gastado: 12,
    });
    expect(await con.servicio.estado()).toEqual({
      alcanzado: true,
      accion: 'DEGRADAR',
      economico: { proveedor: 'OPENAI', modelo: 'gpt-barato' },
    });
    expect(await con.servicio.detenida()).toBe(false);
    const sin = armar({ config: { topeMensualUsd: 10, accionAlTope: 'DEGRADAR' }, gastado: 12 });
    expect(await sin.servicio.detenida()).toBe(true);
  });

  it('con DEGRADAR se detiene igual al llegar al techo duro (el doble del tope)', async () => {
    const { servicio } = armar({
      config: { topeMensualUsd: 10, accionAlTope: 'DEGRADAR', ...ECONOMICO },
      gastado: 20,
    });
    expect(await servicio.estado()).toEqual({
      alcanzado: true,
      accion: 'BLOQUEAR',
      motivo: 'TECHO',
    });
    expect(await servicio.detenida()).toBe(true);
  });

  it('un tope de 0 no detiene la IA', async () => {
    const { servicio } = armar({
      config: { topeMensualUsd: 0, accionAlTope: 'BLOQUEAR' },
      gastado: 5,
    });
    expect(await servicio.estado()).toEqual({ alcanzado: false });
  });

  it('suma el gasto a lo sumo una vez cada 10 s, pero lee el presupuesto en cada llamada', async () => {
    const { servicio, bd } = armar({
      config: { topeMensualUsd: 10, accionAlTope: 'BLOQUEAR' },
      gastado: 1,
    });
    await servicio.estado();
    await servicio.estado();
    expect(bd.usageEvent.aggregate).toHaveBeenCalledTimes(1);
    expect(bd.budgetConfig.findUnique).toHaveBeenCalledTimes(2);
    vi.setSystemTime(new Date('2026-12-13T15:00:10Z'));
    await servicio.estado();
    expect(bd.usageEvent.aggregate).toHaveBeenCalledTimes(2);
  });

  it('suma el mes de Colombia: a las 23:30 del 31 todavía es diciembre', async () => {
    // 23:30 del 31 de diciembre en Colombia son las 04:30 UTC del 1 de enero.
    const { servicio, sumas } = armar({
      config: { topeMensualUsd: 10, accionAlTope: 'BLOQUEAR' },
      ahora: new Date('2027-01-01T04:30:00Z'),
    });
    await servicio.estado();
    expect(sumas[0]).toEqual({
      gte: new Date('2026-12-01T05:00:00Z'),
      lt: new Date('2027-01-01T05:00:00Z'),
    });
  });

  it('si la suma falla, falla (no deja pasar sin tope) y no guarda el error', async () => {
    let falla = true;
    const { servicio } = armar({
      config: { topeMensualUsd: 10, accionAlTope: 'BLOQUEAR' },
      gastado: () => (falla ? Promise.reject(new Error('bd caída')) : Promise.resolve(10)),
    });
    await expect(servicio.estado()).rejects.toThrow('bd caída');
    falla = false;
    expect(await servicio.detenida()).toBe(true);
  });

  it('da el modelo económico guardado, o null', async () => {
    const con = armar({ config: { topeMensualUsd: 10, accionAlTope: 'DEGRADAR', ...ECONOMICO } });
    expect(await con.servicio.modeloEconomico()).toEqual({
      proveedor: 'OPENAI',
      modelo: 'gpt-barato',
    });
    expect(await armar({ config: null }).servicio.modeloEconomico()).toBeNull();
  });
});
