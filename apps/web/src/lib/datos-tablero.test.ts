import { afterEach, describe, expect, it, vi } from 'vitest';
import { avisarContacto, contarVisita, MARCA_VISITA } from './datos-tablero';

function almacen() {
  const datos = new Map<string, string>();
  return {
    getItem: (k: string) => datos.get(k) ?? null,
    setItem: (k: string, v: string) => void datos.set(k, v),
  };
}

describe('datos para el tablero (ADR-043)', () => {
  const fetchFalso = vi.fn((_url: string, _opciones?: RequestInit) =>
    Promise.resolve(new Response(null, { status: 204 })),
  );
  afterEach(() => {
    fetchFalso.mockClear();
    vi.unstubAllGlobals();
  });

  it('cuenta una visita por pestaña: recargar no suma otra', async () => {
    vi.stubGlobal('fetch', fetchFalso);
    const pestana = almacen();
    contarVisita(pestana);
    contarVisita(pestana);
    await Promise.resolve();
    expect(fetchFalso).toHaveBeenCalledTimes(1);
    expect(fetchFalso.mock.calls[0]?.[0]).toContain('visita');
    expect(pestana.getItem(MARCA_VISITA)).toBe('1');
    // Otra pestaña es otra visita; sin almacén no se cuenta.
    contarVisita(almacen());
    contarVisita(null);
    expect(fetchFalso).toHaveBeenCalledTimes(2);
  });

  it('si la API falla, el cliente no se entera', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('sin red'))),
    );
    expect(() => avisarContacto()).not.toThrow();
    expect(() => contarVisita(almacen())).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
  });
});
