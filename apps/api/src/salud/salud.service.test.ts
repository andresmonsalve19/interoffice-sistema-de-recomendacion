import { describe, expect, it, vi } from 'vitest';
import { SaludService, VIGENCIA_CACHE_MS } from './salud.service.js';

function crear(estado: 'ok' | 'error' = 'ok') {
  let ahora = 1_000;
  const comprobar = vi.fn(() => Promise.resolve(estado));
  const servicio = new SaludService(comprobar, () => ahora);
  return { servicio, comprobar, avanzar: (ms: number) => (ahora += ms) };
}

describe('SaludService', () => {
  it('comparte una sola comprobación entre peticiones simultáneas', async () => {
    const { servicio, comprobar } = crear();
    const reportes = await Promise.all(Array.from({ length: 200 }, () => servicio.revisar()));
    expect(comprobar).toHaveBeenCalledTimes(1);
    expect(new Set(reportes.map((r) => r.estado))).toEqual(new Set(['ok']));
  });

  it('reutiliza el resultado mientras está vigente y lo renueva al vencer', async () => {
    const { servicio, comprobar, avanzar } = crear();
    await servicio.revisar();
    avanzar(VIGENCIA_CACHE_MS - 1);
    await servicio.revisar();
    expect(comprobar).toHaveBeenCalledTimes(1);
    avanzar(1);
    await servicio.revisar();
    expect(comprobar).toHaveBeenCalledTimes(2);
  });

  it('reporta degradado si la base de datos falla', async () => {
    const { servicio } = crear('error');
    await expect(servicio.revisar()).resolves.toEqual({
      estado: 'degradado',
      baseDeDatos: 'error',
    });
  });
});
