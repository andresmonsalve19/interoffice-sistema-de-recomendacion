import { COLA_MONITOR_IA, OPCIONES_COLA_MONITOR_IA } from '@interoffice/shared';
import type { PgBoss } from 'pg-boss';
import { describe, expect, it, vi } from 'vitest';
import { iniciarMonitorIa, VIGENCIA_RESULTADO_MS } from './ia.js';

type Atender = (jobs: { id: string; data: unknown; createdOn: Date }[]) => Promise<void>;

function bossFalso() {
  let atender: Atender | undefined;
  const boss = {
    getQueue: vi.fn().mockResolvedValue(null),
    createQueue: vi.fn().mockResolvedValue(undefined),
    updateQueue: vi.fn().mockResolvedValue(undefined),
    work: vi.fn((_cola: string, _opciones: object, fn: Atender) => {
      atender = fn;
      return Promise.resolve('id');
    }),
  };
  return {
    boss: boss as unknown as PgBoss,
    falso: boss,
    atender: (jobs: Parameters<Atender>[0]) => atender!(jobs),
  };
}

describe('iniciarMonitorIa', () => {
  it('sin monitor no atiende la cola', async () => {
    const { boss, falso } = bossFalso();
    expect(await iniciarMonitorIa(boss, null, () => {})).toBe(false);
    expect(falso.work).not.toHaveBeenCalled();
  });

  it('pasa a Kuma lo que deja la API; descarta lo viejo y lo que no cumple el esquema', async () => {
    const { boss, falso, atender } = bossFalso();
    const avisar = vi.fn().mockResolvedValue(undefined);
    const log = vi.fn();
    const ahora = 1_000_000_000;
    expect(await iniciarMonitorIa(boss, avisar, log, () => ahora)).toBe(true);
    expect(falso.createQueue).toHaveBeenCalledWith(COLA_MONITOR_IA, OPCIONES_COLA_MONITOR_IA);
    await atender([
      {
        id: '1',
        data: { estado: 'down', mensaje: 'OpenAI rechazó la clave.' },
        createdOn: new Date(ahora),
      },
      {
        id: '2',
        data: { estado: 'up', mensaje: 'viejo' },
        createdOn: new Date(ahora - VIGENCIA_RESULTADO_MS - 1),
      },
      { id: '3', data: { estado: 'raro', mensaje: 'x' }, createdOn: new Date(ahora) },
      { id: '4', data: { estado: 'up', mensaje: 'a\nb' }, createdOn: new Date(ahora) },
    ]);
    expect(avisar).toHaveBeenCalledTimes(1);
    expect(avisar).toHaveBeenCalledWith('down', 'OpenAI rechazó la clave.');
    expect(log).toHaveBeenCalledTimes(2);
  });
});
