import { afterEach, describe, expect, it, vi } from 'vitest';
import { calificar } from './retroalimentacion';

afterEach(() => vi.unstubAllGlobals());

function simularFetch(estado = 204) {
  const llamadas: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit) => {
      llamadas.push({ url, init });
      return Promise.resolve(
        new Response(
          estado === 204 ? null : JSON.stringify({ error: 'no_encontrado', mensaje: 'No existe.' }),
          { status: estado, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    }),
  );
  return llamadas;
}

describe('calificar', () => {
  it('manda el voto con el comentario recortado, y sin él si queda vacío', async () => {
    const llamadas = simularFetch();
    await calificar({
      conversacionId: 'c',
      mensajeId: 'm',
      valor: 'DOWN',
      comentario: '  Faltó  ',
    });
    await calificar({ conversacionId: 'c', mensajeId: 'm', valor: 'UP', comentario: '   ' });
    expect(llamadas.map((l) => [l.url, l.init.method])).toEqual([
      ['/api/cliente/retroalimentacion', 'POST'],
      ['/api/cliente/retroalimentacion', 'POST'],
    ]);
    expect(JSON.parse(llamadas[0]?.init.body as string)).toEqual({
      conversacionId: 'c',
      mensajeId: 'm',
      valor: 'DOWN',
      comentario: 'Faltó',
    });
    expect(JSON.parse(llamadas[1]?.init.body as string)).toEqual({
      conversacionId: 'c',
      mensajeId: 'm',
      valor: 'UP',
    });
  });

  it('un rechazo de la API llega como error con su mensaje', async () => {
    simularFetch(404);
    await expect(calificar({ conversacionId: 'c', mensajeId: 'm', valor: 'UP' })).rejects.toThrow(
      'No existe.',
    );
  });
});
