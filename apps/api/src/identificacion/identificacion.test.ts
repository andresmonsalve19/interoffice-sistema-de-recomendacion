import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ENTORNO_PRUEBA } from '../entorno.prueba.js';
import { Huellas, nuevoCodigo } from './huellas.js';
import { TurnstileCloudflare } from './turnstile.js';

describe('Huellas', () => {
  const huellas = new Huellas(randomBytes(32));
  const SESION = '0190d1f0-0000-7000-8000-000000000001';

  it('el código vale solo en su sesión y con la misma clave maestra', () => {
    const hash = huellas.codigo(SESION, '012345');
    expect(huellas.codigoCorrecto(SESION, '012345', hash)).toBe(true);
    expect(huellas.codigoCorrecto(SESION, '012346', hash)).toBe(false);
    expect(huellas.codigoCorrecto('0190d1f0-0000-7000-8000-000000000002', '012345', hash)).toBe(
      false,
    );
    expect(new Huellas(randomBytes(32)).codigoCorrecto(SESION, '012345', hash)).toBe(false);
    expect(huellas.codigoCorrecto(SESION, '012345', 'abc')).toBe(false);
  });

  it('cada uso tiene su clave: la misma entrada da hashes distintos', () => {
    const ip = huellas.ip('198.51.100.7');
    expect(ip).toMatch(/^[0-9a-f]{64}$/);
    expect(huellas.limite('identificarIp', '198.51.100.7')).not.toContain(ip);
    expect(huellas.limite('a', 'x')).not.toBe(huellas.limite('b', 'x').replace(/^b/, 'a'));
    expect(huellas.limite('identificarIp', '198.51.100.7')).toMatch(/^identificarIp:[0-9a-f]{64}$/);
  });

  it('códigos de 6 dígitos, con ceros a la izquierda', () => {
    for (let i = 0; i < 200; i++) expect(nuevoCodigo()).toMatch(/^\d{6}$/);
  });
});

describe('TurnstileCloudflare', () => {
  afterEach(() => vi.unstubAllGlobals());

  const real = { ...ENTORNO_PRUEBA, TURNSTILE_SECRET: 'clave-real-de-prueba' };
  const respuesta = (datos: object, status = 200) =>
    vi.fn().mockResolvedValue(new Response(JSON.stringify(datos), { status }));

  it('exige éxito, el host de la web y la acción', async () => {
    const verificador = new TurnstileCloudflare(real);
    const casos: [object, boolean][] = [
      [{ success: true, hostname: 'www.prueba.co', action: 'identificar' }, true],
      [{ success: true, hostname: 'otro.co', action: 'identificar' }, false],
      [{ success: true, hostname: 'www.prueba.co', action: 'registro' }, false],
      [{ success: 'true', hostname: 'www.prueba.co', action: 'identificar' }, false],
      [{ success: false }, false],
    ];
    for (const [datos, esperado] of casos) {
      vi.stubGlobal('fetch', respuesta(datos));
      expect(
        await verificador.verificar('t', '198.51.100.7', 'identificar'),
        JSON.stringify(datos),
      ).toBe(esperado);
    }
  });

  it('envía la clave, el token y la IP; falla cerrado si Cloudflare falla', async () => {
    const verificador = new TurnstileCloudflare(real);
    const llamada = respuesta({ success: true, hostname: 'www.prueba.co', action: 'registro' });
    vi.stubGlobal('fetch', llamada);
    expect(await verificador.verificar('tok', '198.51.100.7', 'registro')).toBe(true);
    const opciones = (
      llamada.mock.calls[0] as [string, RequestInit & { body: URLSearchParams }]
    )[1];
    expect(opciones.redirect).toBe('error');
    const cuerpo = opciones.body;
    expect(Object.fromEntries(cuerpo)).toEqual({
      secret: 'clave-real-de-prueba',
      response: 'tok',
      remoteip: '198.51.100.7',
    });

    vi.stubGlobal('fetch', respuesta({ success: true }, 500));
    expect(await verificador.verificar('tok', 'ip', 'registro')).toBe(false);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('red')));
    expect(await verificador.verificar('tok', 'ip', 'registro')).toBe(false);
    expect(await verificador.verificar('x'.repeat(2049), 'ip', 'registro')).toBe(false);
  });

  it('con la clave de prueba de Cloudflare no revisa host ni acción', async () => {
    vi.stubGlobal('fetch', respuesta({ success: true, hostname: 'example.com', action: '' }));
    expect(await new TurnstileCloudflare(ENTORNO_PRUEBA).verificar('t', 'ip', 'registro')).toBe(
      true,
    );
  });
});
