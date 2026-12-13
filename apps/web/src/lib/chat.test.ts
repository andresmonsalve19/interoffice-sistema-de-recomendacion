import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorApi } from './api';
import { enviarMensaje, pedirTarjetas, SILENCIO_MAXIMO_MS, urlImagen } from './chat';
import type { Respuesta } from './flujo';

afterEach(() => {
  vi.unstubAllGlobals();
});

function flujo(eventos: string[], cerrar = true): Response {
  const codificador = new TextEncoder();
  const cuerpo = new ReadableStream<Uint8Array>({
    start(control) {
      for (const e of eventos) control.enqueue(codificador.encode(e));
      if (cerrar) control.close();
    },
  });
  return new Response(cuerpo, { headers: { 'content-type': 'text/event-stream' } });
}

const dato = (valor: unknown) => `data: ${JSON.stringify(valor)}\n\n`;

describe('enviarMensaje', () => {
  it('manda el mensaje con la conversación y entrega la respuesta mientras llega', async () => {
    const pedido = vi
      .fn()
      .mockResolvedValue(
        flujo([
          dato({ type: 'start', messageMetadata: { conversacionId: 'c-2' } }),
          dato({ type: 'text-start', id: 't' }),
          dato({ type: 'text-delta', id: 't', delta: 'Hola' }),
          dato({ type: 'finish' }),
          'data: [DONE]\n\n',
        ]),
      );
    vi.stubGlobal('fetch', pedido);
    const cambios: Respuesta[] = [];
    const r = await enviarMensaje({
      conversacionId: 'c-1',
      mensaje: 'Busco una silla',
      senal: new AbortController().signal,
      alCambiar: (x) => cambios.push(x),
    });
    expect(pedido).toHaveBeenCalledWith(
      '/api/cliente/chat',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        body: JSON.stringify({ conversacionId: 'c-1', mensaje: 'Busco una silla' }),
      }),
    );
    expect(r).toMatchObject({ conversacionId: 'c-2', fin: 'terminada' });
    expect(cambios.length).toBeGreaterThan(2);
  });

  it('sin conversación no manda el campo', async () => {
    const pedido = vi.fn().mockResolvedValue(flujo([dato({ type: 'finish' })]));
    vi.stubGlobal('fetch', pedido);
    await enviarMensaje({
      conversacionId: null,
      mensaje: 'Hola',
      senal: new AbortController().signal,
      alCambiar: () => undefined,
    });
    expect((pedido.mock.calls[0]?.[1] as RequestInit).body).toBe('{"mensaje":"Hola"}');
  });

  it('un rechazo de la API antes del flujo es ErrorApi con su código', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json(
            { error: 'conversacion_llena', mensaje: 'Inicie una nueva.' },
            { status: 409 },
          ),
        ),
    );
    const envio = enviarMensaje({
      conversacionId: 'c',
      mensaje: 'x',
      senal: new AbortController().signal,
      alCambiar: () => undefined,
    });
    await expect(envio).rejects.toMatchObject({ estado: 409, codigo: 'conversacion_llena' });
  });

  it('sin red es sin_conexion', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const envio = enviarMensaje({
      conversacionId: null,
      mensaje: 'x',
      senal: new AbortController().signal,
      alCambiar: () => undefined,
    });
    await expect(envio).rejects.toBeInstanceOf(ErrorApi);
  });

  it('un flujo cortado sin fin queda en error con lo que llegó', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          flujo([
            dato({ type: 'text-start', id: 't' }),
            dato({ type: 'text-delta', id: 't', delta: 'Med' }),
          ]),
        ),
    );
    const r = await enviarMensaje({
      conversacionId: null,
      mensaje: 'x',
      senal: new AbortController().signal,
      alCambiar: () => undefined,
    });
    expect(r.fin).toBe('error');
    expect(r.partes).toHaveLength(1);
  });

  it('detener cancela y deja la respuesta detenida', async () => {
    const control = new AbortController();
    vi.stubGlobal(
      'fetch',
      vi.fn((_: string, opciones: RequestInit) => {
        const codificador = new TextEncoder();
        const cuerpo = new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(codificador.encode(dato({ type: 'text-start', id: 't' })));
            opciones.signal?.addEventListener('abort', () =>
              c.error(new DOMException('Abortado', 'AbortError')),
            );
          },
        });
        return Promise.resolve(new Response(cuerpo));
      }),
    );
    const envio = enviarMensaje({
      conversacionId: null,
      mensaje: 'x',
      senal: control.signal,
      alCambiar: () => control.abort(),
    });
    expect((await envio).fin).toBe('detenida');
  });

  it('corta si la API no manda ni las cabeceras en el plazo de los latidos', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn(
          (_: string, opciones: RequestInit) =>
            new Promise<Response>((_resolver, rechazar) => {
              opciones.signal?.addEventListener('abort', () =>
                rechazar(new DOMException('Abortado', 'AbortError')),
              );
            }),
        ),
      );
      const envio = enviarMensaje({
        conversacionId: null,
        mensaje: 'x',
        senal: new AbortController().signal,
        alCambiar: () => undefined,
      });
      const esperado = expect(envio).rejects.toMatchObject({ codigo: 'sin_conexion' });
      await vi.advanceTimersByTimeAsync(SILENCIO_MAXIMO_MS);
      await esperado;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('pedirTarjetas', () => {
  it('pide solo los ids (la lista la pone la sesión en el servidor) y devuelve las tarjetas', async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ tarjetas: [{ id: 'a' }] }), {
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetch);
    await expect(pedirTarjetas(['a'])).resolves.toEqual([{ id: 'a' }]);
    const [url, opciones] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/api\/cliente\/tarjetas$/);
    expect(opciones.method).toBe('POST');
    expect(JSON.parse(opciones.body as string)).toEqual({ ids: ['a'] });
  });
});

describe('urlImagen', () => {
  it('arma la ruta de la API para las rutas de la BD', () => {
    expect(urlImagen('catalogo/imagenes/sillas-gerente/kan-gr.png')).toBe(
      '/api/cliente/imagenes/catalogo/imagenes/sillas-gerente/kan-gr.png',
    );
    expect(urlImagen('productos/0190a3b2-1111-4000-8000-000000000001.webp')).toBe(
      '/api/cliente/imagenes/productos/0190a3b2-1111-4000-8000-000000000001.webp',
    );
  });

  it('descarta rutas raras', () => {
    for (const ruta of ['../x.png', 'a//b.png', 'https://otro/x.png', 'a/b.svg', 'A/b.png', '']) {
      expect(urlImagen(ruta)).toBeNull();
    }
  });
});
