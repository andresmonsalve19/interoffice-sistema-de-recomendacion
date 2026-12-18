import { describe, expect, it, vi } from 'vitest';
import { crearAvisoKuma, fichaDePush, sinAvisoKuma } from './aviso-kuma.js';

const FICHA = 'Ab3_kd-9XyZ';

describe('fichaDePush', () => {
  it('saca la ficha de la URL de push que da Kuma, o la acepta sola', () => {
    expect(
      fichaDePush(`https://monitor.example.test/api/push/${FICHA}?status=up&msg=OK&ping=`),
    ).toBe(FICHA);
    expect(fichaDePush(`http://kuma:3001/api/push/${FICHA}`)).toBe(FICHA);
    expect(fichaDePush(`  ${FICHA}\n`)).toBe(FICHA);
  });

  it('rechaza lo que no es una ficha', () => {
    expect(fichaDePush('corta')).toBeNull();
    expect(fichaDePush('ficha mala!')).toBeNull();
    expect(fichaDePush('https://monitor.example.test/api/push/../admin')).toBeNull();
    expect(fichaDePush('a'.repeat(129))).toBeNull();
  });
});

describe('crearAvisoKuma', () => {
  const respuesta = (cuerpo: unknown, estado = 200) =>
    new Response(JSON.stringify(cuerpo), { status: estado });

  it('sin ficha no avisa', async () => {
    const pedir = vi.fn<typeof fetch>();
    const avisar = crearAvisoKuma({ ficha: undefined, log: () => {}, pedir });
    expect(avisar).toBe(sinAvisoKuma);
    expect(await avisar('up', 'x')).toBe(false);
    expect(pedir).not.toHaveBeenCalled();
  });

  it('manda el estado y el mensaje a Kuma por Caddy, sin seguir redirecciones', async () => {
    const pedir = vi.fn<typeof fetch>().mockResolvedValue(respuesta({ ok: true }));
    const avisar = crearAvisoKuma({ ficha: FICHA, log: () => {}, pedir });
    expect(await avisar('down', 'Falló:\nPrismaClientKnownRequestError P1001')).toBe(true);
    const [url, opciones] = pedir.mock.calls[0]!;
    const pedida = new URL(url);
    expect(pedida.origin).toBe('http://172.30.11.10:8080');
    expect(pedida.pathname).toBe(`/api/push/${FICHA}`);
    expect(pedida.searchParams.get('status')).toBe('down');
    expect(pedida.searchParams.get('msg')).toBe('Falló: PrismaClientKnownRequestError P1001');
    expect(opciones).toMatchObject({ redirect: 'error' });
    expect(opciones?.signal).toBeInstanceOf(AbortSignal);
  });

  it('acorta el mensaje y respeta otra base', async () => {
    const pedir = vi.fn<typeof fetch>().mockResolvedValue(respuesta({ ok: true }));
    const avisar = crearAvisoKuma({
      ficha: FICHA,
      base: 'http://localhost:3001/',
      log: () => {},
      pedir,
    });
    await avisar('up', 'x'.repeat(500));
    const pedida = new URL(pedir.mock.calls[0]![0]);
    expect(pedida.origin).toBe('http://localhost:3001');
    expect(pedida.searchParams.get('msg')).toHaveLength(200);
  });

  it('si Kuma no lo recibe o no responde, lo dice sin la ficha y no lanza', async () => {
    const log = vi.fn();
    const casos: Array<() => Promise<Response>> = [
      () => Promise.resolve(respuesta({ ok: false, msg: 'Monitor not found or not active.' }, 404)),
      () => Promise.resolve(respuesta({ ok: false })),
      () => Promise.resolve(new Response('no es json', { status: 200 })),
      // Un `{"ok":true}` tras 8 KB de relleno: no se lee más allá de 4 KB.
      () => Promise.resolve(new Response(`${' '.repeat(8192)}{"ok":true}`, { status: 200 })),
      () => Promise.reject(new TypeError('fetch failed')),
      () => Promise.reject(new DOMException('tiempo', 'TimeoutError')),
    ];
    for (const caso of casos) {
      const avisar = crearAvisoKuma({ ficha: FICHA, log, pedir: caso });
      expect(await avisar('up', 'bien')).toBe(false);
    }
    expect(log).toHaveBeenCalledTimes(casos.length);
    const escrito = log.mock.calls.map(([texto]) => String(texto)).join('\n');
    expect(escrito).not.toContain(FICHA);
    expect(escrito).not.toContain('Monitor not found');
    expect(escrito).toContain('HTTP 404');
    expect(escrito).toContain('TimeoutError');
  });
});
