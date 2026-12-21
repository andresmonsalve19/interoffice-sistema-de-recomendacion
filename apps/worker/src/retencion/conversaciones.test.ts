import type { ClientePrisma } from '@interoffice/db';
import { describe, expect, it, vi } from 'vitest';
import type { AvisarKuma } from '../aviso-kuma.js';
import { vueltaDeRetencion } from './conversaciones.js';

/** Una BD sin conversaciones vencidas: el lote no encuentra nada. */
function bdVacia(): ClientePrisma {
  const tx = {
    $executeRaw: () => Promise.resolve(0),
    $queryRaw: () => Promise.resolve([]),
  };
  return {
    $transaction: (trabajo: (t: typeof tx) => Promise<unknown>) => trabajo(tx),
    $executeRaw: () => Promise.resolve(0),
    clientPasswordReset: { deleteMany: () => Promise.resolve({ count: 0 }) },
    cartEvent: { deleteMany: () => Promise.resolve({ count: 0 }) },
    contactClick: { deleteMany: () => Promise.resolve({ count: 0 }) },
    solicitudAsesor: { deleteMany: () => Promise.resolve({ count: 0 }) },
    searchMiss: { deleteMany: () => Promise.resolve({ count: 0 }) },
    clientSession: { updateMany: () => Promise.resolve({ count: 0 }) },
  } as unknown as ClientePrisma;
}

/** Una BD caída, con la URL y la clave en el mensaje (como a veces las trae Prisma). */
function bdCaida(): ClientePrisma {
  const error = Object.assign(
    new Error('No se pudo conectar a postgresql://app:clave-secreta@postgres:5432/interoffice'),
    { code: 'P1001' },
  );
  return {
    $transaction: () => Promise.reject(error),
    clientPasswordReset: { deleteMany: () => Promise.reject(error) },
  } as unknown as ClientePrisma;
}

describe('vueltaDeRetencion y el aviso a Kuma', () => {
  it('avisa «up» aunque no haya nada que borrar, sin escribir en el log', async () => {
    const log = vi.fn();
    const avisar = vi.fn<AvisarKuma>().mockResolvedValue(true);
    await vueltaDeRetencion(bdVacia(), log, avisar);
    expect(avisar).toHaveBeenCalledExactlyOnceWith(
      'up',
      '0 conversaciones, 0 casos, 0 enlaces vencidos y 0 datos del tablero borrados.',
    );
    expect(log).not.toHaveBeenCalled();
  });

  it('si falla, avisa «down» con el tipo y el código, nunca el mensaje, y no lanza', async () => {
    const log = vi.fn();
    const avisar = vi.fn<AvisarKuma>().mockResolvedValue(true);
    await expect(vueltaDeRetencion(bdCaida(), log, avisar)).resolves.toBeUndefined();
    expect(avisar).toHaveBeenCalledExactlyOnceWith('down', 'No se pudieron borrar: Error P1001');
    const escrito = JSON.stringify([log.mock.calls, avisar.mock.calls]);
    expect(escrito).not.toContain('clave-secreta');
  });

  it('si Kuma no responde, el trabajo termina igual', async () => {
    const avisar = vi.fn<AvisarKuma>().mockResolvedValue(false);
    await expect(vueltaDeRetencion(bdVacia(), () => {}, avisar)).resolves.toBeUndefined();
  });

  it('si el aviso lanza, no se cuenta como un borrado que falló', async () => {
    const log = vi.fn();
    const avisar = vi.fn<AvisarKuma>().mockRejectedValue(new TypeError('x'));
    await expect(vueltaDeRetencion(bdVacia(), log, avisar)).resolves.toBeUndefined();
    expect(avisar).toHaveBeenCalledExactlyOnceWith(
      'up',
      '0 conversaciones, 0 casos, 0 enlaces vencidos y 0 datos del tablero borrados.',
    );
    expect(log).toHaveBeenCalledExactlyOnceWith('[retencion] no se pudo avisar a Kuma: TypeError');
  });
});
