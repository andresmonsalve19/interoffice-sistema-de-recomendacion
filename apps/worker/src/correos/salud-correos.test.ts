import type { ClientePrisma } from '@interoffice/db';
import type { PgBoss } from 'pg-boss';
import { describe, expect, it, vi } from 'vitest';
import {
  COLA_SALUD_CORREOS,
  conPausaTrasEauth,
  iniciarSaludCorreos,
  MINUTOS_ATASCADA,
  PAUSA_TRAS_EAUTH_MS,
  revisarCorreos,
} from './salud-correos.js';

const AHORA = new Date('2026-12-18T15:00:00Z');

function bdCon(atascadas: number) {
  const count = vi.fn().mockResolvedValue(atascadas);
  return { bd: { quote: { count } } as unknown as ClientePrisma, count };
}

describe('revisarCorreos', () => {
  it('up si el correo responde y no hay cotizaciones atascadas', async () => {
    const { bd, count } = bdCon(0);
    const r = await revisarCorreos(bd, () => Promise.resolve(true), AHORA);
    expect(r).toEqual({ estado: 'up', mensaje: expect.stringContaining('responde') as string });
    // Solo las pendientes de entre 24 horas y 60 minutos atrás.
    expect(count).toHaveBeenCalledWith({
      where: {
        envioEstado: 'PENDIENTE',
        createdAt: {
          lt: new Date(AHORA.getTime() - MINUTOS_ATASCADA * 60_000),
          gte: new Date(AHORA.getTime() - 24 * 60 * 60_000),
        },
      },
    });
  });

  it('down si el servidor de correo no responde, solo con el tipo y el código del error', async () => {
    const { bd, count } = bdCon(0);
    const error = Object.assign(new Error('Invalid login: usuario@example.test clave'), {
      code: 'EAUTH',
    });
    const r = await revisarCorreos(bd, () => Promise.reject(error), AHORA);
    expect(r.estado).toBe('down');
    expect(r.mensaje).toBe('El servidor de correo no responde (Error EAUTH).');
    expect(r.mensaje).not.toContain('usuario@example.test');
    expect(count).not.toHaveBeenCalled();
  });

  it('down con cuántas cotizaciones esperan su correo', async () => {
    expect((await revisarCorreos(bdCon(1).bd, () => Promise.resolve(true), AHORA)).mensaje).toBe(
      'Una cotización espera su correo hace más de 60 minutos.',
    );
    const r = await revisarCorreos(bdCon(3).bd, () => Promise.resolve(true), AHORA);
    expect(r).toEqual({
      estado: 'down',
      mensaje: '3 cotizaciones esperan su correo hace más de 60 minutos.',
    });
  });
});

describe('iniciarSaludCorreos', () => {
  function bossFalso() {
    let trabajo: (() => Promise<void>) | undefined;
    const boss = {
      getQueue: vi.fn().mockResolvedValue(null),
      createQueue: vi.fn().mockResolvedValue(undefined),
      updateQueue: vi.fn().mockResolvedValue(undefined),
      work: vi.fn((_cola: string, _opciones: unknown, fn: () => Promise<void>) => {
        trabajo = fn;
        return Promise.resolve('id');
      }),
      schedule: vi.fn().mockResolvedValue(undefined),
      unschedule: vi.fn().mockResolvedValue(undefined),
    };
    return { boss, correr: () => trabajo?.() };
  }

  it('sin monitor no corre y quita el horario guardado', async () => {
    const { boss } = bossFalso();
    const iniciado = await iniciarSaludCorreos(
      boss as unknown as PgBoss,
      bdCon(0).bd,
      () => Promise.resolve(true),
      null,
      () => {},
    );
    expect(iniciado).toBe(false);
    expect(boss.unschedule).toHaveBeenCalledWith(COLA_SALUD_CORREOS);
    expect(boss.work).not.toHaveBeenCalled();
  });

  it('cada 5 minutos le avisa a Kuma; si la BD falla, avisa down con el tipo del error', async () => {
    const { boss, correr } = bossFalso();
    const avisar = vi.fn().mockResolvedValue(true);
    const count = vi
      .fn()
      .mockResolvedValueOnce(0)
      .mockRejectedValueOnce(Object.assign(new Error('postgresql://u:p@x'), { code: 'P1001' }));
    await iniciarSaludCorreos(
      boss as unknown as PgBoss,
      { quote: { count } } as unknown as ClientePrisma,
      () => Promise.resolve(true),
      avisar,
      () => {},
    );
    expect(boss.schedule).toHaveBeenCalledWith(COLA_SALUD_CORREOS, '*/5 * * * *', null, {
      tz: 'America/Bogota',
    });
    await correr();
    expect(avisar).toHaveBeenLastCalledWith('up', expect.any(String));
    await correr();
    expect(avisar).toHaveBeenLastCalledWith('down', 'No se pudo revisar (Error P1001).');
  });
});

describe('conPausaTrasEauth', () => {
  it('el umbral cubre los reintentos de la cotización', () => {
    expect(MINUTOS_ATASCADA).toBe(60);
  });

  it('tras EAUTH no se vuelve a identificar hasta pasada la pausa; otro error no pausa', async () => {
    let reloj = 0;
    const rechazo = Object.assign(new Error('535 auth failed'), { code: 'EAUTH' });
    const verificar = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }))
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(rechazo)
      .mockResolvedValue(true);
    const conPausa = conPausaTrasEauth(verificar, () => reloj);
    await expect(conPausa()).rejects.toMatchObject({ code: 'ETIMEDOUT' });
    await expect(conPausa()).resolves.toBe(true);
    await expect(conPausa()).rejects.toBe(rechazo);
    reloj += PAUSA_TRAS_EAUTH_MS - 1;
    await expect(conPausa()).rejects.toBe(rechazo);
    expect(verificar).toHaveBeenCalledTimes(3);
    reloj += 1;
    await expect(conPausa()).resolves.toBe(true);
    expect(verificar).toHaveBeenCalledTimes(4);
  });
});
