import { describe, expect, it, vi } from 'vitest';
import { AuditoriaService, type CambioAuditado, LOTE_AUDITORIA } from './auditoria.service.js';

describe('registrarCambios', () => {
  it('inserta en lotes, sin pasar el tope de parámetros de PostgreSQL', async () => {
    const createMany = vi
      .fn<(args: { data: unknown[] }) => Promise<{ count: number }>>()
      .mockResolvedValue({ count: 0 });
    const bd = { auditLog: { createMany } } as never;
    const cambio: CambioAuditado = {
      actorId: null,
      accion: 'precio.quitado',
      entidad: 'PriceListItem',
      entidadId: null,
      antes: null,
      despues: null,
      ip: null,
    };
    const auditoria = new AuditoriaService(bd);
    await auditoria.registrarCambios(Array(LOTE_AUDITORIA * 2 + 1).fill(cambio), bd);
    expect(createMany.mock.calls.map(([{ data }]) => data.length)).toEqual([
      LOTE_AUDITORIA,
      LOTE_AUDITORIA,
      1,
    ]);
    createMany.mockClear();
    await auditoria.registrarCambios([], bd);
    expect(createMany).not.toHaveBeenCalled();
  });
});
