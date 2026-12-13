import { afterEach, describe, expect, it, vi } from 'vitest';
import { salir } from './sesion';

afterEach(() => {
  vi.unstubAllGlobals();
});

const json = (estado: number, error: string) =>
  Response.json({ error, mensaje: 'x' }, { status: estado });

/** `fetch` que responde a la API con `api` y a la salida de respaldo con 204. */
function simular(api: () => Promise<Response>) {
  const llamado = vi.fn((url: string) =>
    url === '/salir' ? Promise.resolve(new Response(null, { status: 204 })) : api(),
  );
  vi.stubGlobal('fetch', llamado);
  return () => llamado.mock.calls.some(([url]) => url === '/salir');
}

describe('salir', () => {
  it('con la API: sale sin la salida de respaldo', async () => {
    const usoRespaldo = simular(() => Promise.resolve(new Response(null, { status: 204 })));
    await expect(salir()).resolves.toBe(true);
    expect(usoRespaldo()).toBe(false);
  });

  it('sin sesión ya es haber salido', async () => {
    const usoRespaldo = simular(() => Promise.resolve(json(401, 'sin_sesion')));
    await expect(salir()).resolves.toBe(true);
    expect(usoRespaldo()).toBe(false);
  });

  it('un rechazo de la API no borra la cookie aquí: la sesión seguiría viva', async () => {
    const usoRespaldo = simular(() => Promise.resolve(json(403, 'origen_invalido')));
    await expect(salir()).resolves.toBe(false);
    expect(usoRespaldo()).toBe(false);
  });

  it.each([
    ['sin red', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['con el proxy sin la API', () => Promise.resolve(new Response('<html>', { status: 502 }))],
  ])('%s usa la salida de respaldo', async (_caso, api) => {
    const usoRespaldo = simular(api);
    await expect(salir()).resolves.toBe(true);
    expect(usoRespaldo()).toBe(true);
  });
});
