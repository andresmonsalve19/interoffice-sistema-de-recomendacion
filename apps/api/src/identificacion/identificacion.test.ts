import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { valoresOriginales } from '@interoffice/shared';
import { ENTORNO_PRUEBA } from '../entorno.prueba.js';
import {
  textoAvisoContrasena,
  textoAvisoContrasenaCambiada,
  textoEnlaceRecuperacion,
} from './correo.js';
import { Huellas } from './huellas.js';
import { TurnstileCloudflare } from './turnstile.js';

describe('Huellas', () => {
  const huellas = new Huellas(randomBytes(32));
  it('cada uso tiene su clave: la misma entrada da hashes distintos', () => {
    const ip = huellas.ip('198.51.100.7');
    expect(ip).toMatch(/^[0-9a-f]{64}$/);
    expect(huellas.limite('identificarIp', '198.51.100.7')).not.toContain(ip);
    expect(huellas.limite('a', 'x')).not.toBe(huellas.limite('b', 'x').replace(/^b/, 'a'));
    expect(huellas.limite('identificarIp', '198.51.100.7')).toMatch(/^identificarIp:[0-9a-f]{64}$/);
  });

  it('la etiqueta del cliente es estable y depende de la clave maestra', () => {
    const id = '0190d1f0-0000-7000-8000-000000000001';
    expect(huellas.etiquetaCliente(id)).toMatch(/^[0-9a-f]{16}$/);
    expect(huellas.etiquetaCliente(id)).toBe(huellas.etiquetaCliente(id));
    expect(new Huellas(randomBytes(32)).etiquetaCliente(id)).not.toBe(huellas.etiquetaCliente(id));
  });
});

describe('Aviso de contraseña creada', () => {
  it('nombra a cada asesor como «NOMBRE: número» (ADR-051)', () => {
    const empresa = {
      ...valoresOriginales('empresa'),
      asesores: [
        { nombre: 'Ana Pérez', telefono: '313 529 34 49' },
        { nombre: null, telefono: '314 594 89 23' },
      ],
    };
    expect(textoAvisoContrasena(undefined, empresa).texto).toContain(
      'llame a comercial (Ana Pérez: 313 529 34 49 o 314 594 89 23) o escriba a',
    );
  });

  it('dice qué pasó y a quién llamar, sin datos del cliente', () => {
    const { asunto, texto } = textoAvisoContrasena();
    expect(asunto).toBe('Se creó una contraseña para su cuenta en Interoffice');
    expect(texto).toContain('Se creó una contraseña para entrar con su documento');
    expect(texto).toContain('Si no fue usted, comuníquese con Interoffice');
    expect(texto).toContain('313 529 34 49');
    expect(texto).toContain('comercial@interoffice.com.co');
  });

  it('con los textos originales sale igual que antes de Configuración', () => {
    expect(textoAvisoContrasena().texto).toBe(
      [
        'Se creó una contraseña para entrar con su documento al asesor de Comercializadora Interoffice.',
        '',
        'Si fue usted, no tiene que hacer nada.',
        'Si no fue usted, comuníquese con Interoffice cuanto antes: llame a comercial (313 529 34 49 o 314 594 89 23) o escriba a comercial@interoffice.com.co.',
      ].join('\n'),
    );
    const enlace = textoEnlaceRecuperacion('https://x.test/recuperar#t');
    expect(enlace.asunto).toBe('Cambie su contraseña de Interoffice');
    expect(enlace.texto).toContain('\nhttps://x.test/recuperar#t\n');
    expect(enlace.texto).toContain('durante 30 minutos');
    expect(textoAvisoContrasenaCambiada().asunto).toBe(
      'Se cambió la contraseña de su cuenta en Interoffice',
    );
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
      [{ success: true, hostname: 'www.prueba.co', action: 'contrasena' }, false],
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
