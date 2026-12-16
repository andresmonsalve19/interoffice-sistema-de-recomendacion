import { afterEach, describe, expect, it, vi } from 'vitest';
import { abrirConversacion, cuando, listarConversaciones } from './conversaciones';

afterEach(() => vi.unstubAllGlobals());

function simularFetch(cuerpo: unknown) {
  const llamadas: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit) => {
      llamadas.push({ url, init });
      return Promise.resolve(
        new Response(JSON.stringify(cuerpo), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    }),
  );
  return llamadas;
}

describe('conversaciones guardadas', () => {
  it('lista con GET y abre con POST sin cuerpo', async () => {
    const llamadas = simularFetch({ conversaciones: [{ id: 'a' }] });
    expect(await listarConversaciones()).toEqual([{ id: 'a' }]);
    await abrirConversacion('0190a000-0000-7000-8000-00000000000a');
    expect(llamadas.map((l) => [l.url, l.init.method, l.init.body ?? null])).toEqual([
      ['/api/cliente/conversaciones', 'GET', null],
      ['/api/cliente/conversaciones/0190a000-0000-7000-8000-00000000000a/abrir', 'POST', null],
    ]);
  });

  it('solo un uuid entra en la ruta', async () => {
    const llamadas = simularFetch({ id: 'x', mensajes: [], llena: false });
    await expect(abrirConversacion('../carrito')).rejects.toThrow('inválido');
    expect(llamadas).toEqual([]);
  });
});

describe('cuando', () => {
  // 16 de diciembre de 2026, 3:00 p. m. en Bogotá (UTC−5).
  const ahora = new Date('2026-12-16T20:00:00Z');

  it('dice hoy y ayer con la hora de Bogotá', () => {
    expect(cuando('2026-12-16T14:30:00Z', ahora)).toMatch(/^Hoy, 9:30\sa\.\sm\.$/);
    expect(cuando('2026-12-15T23:10:00Z', ahora)).toMatch(/^Ayer, 6:10\sp\.\sm\.$/);
    // A las 11 p. m. de Bogotá del 15 ya es 16 en UTC: sigue siendo ayer.
    expect(cuando('2026-12-16T04:00:00Z', ahora)).toMatch(/^Ayer, 11:00\sp\.\sm\.$/);
  });

  it('antes, la fecha; de otro año, con el año', () => {
    expect(cuando('2026-12-01T15:00:00Z', ahora)).toBe('1 de diciembre');
    expect(cuando('2025-12-01T15:00:00Z', ahora)).toBe('1 de diciembre de 2025');
    expect(cuando('no es fecha', ahora)).toBe('');
  });
});
