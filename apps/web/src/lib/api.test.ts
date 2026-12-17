import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorApi, errorDeRespuesta, pedirApi, rutaApi, SIN_CONEXION, unirSenales } from './api';
import { reiniciarActividadEnMemoria, ultimaActividad } from './inactividad';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('rutaApi', () => {
  it('une el prefijo de la API del cliente', () => {
    expect(rutaApi('sesion')).toBe('/api/cliente/sesion');
    expect(rutaApi('/codigo/verificar')).toBe('/api/cliente/codigo/verificar');
  });

  it('rechaza rutas que se salen del prefijo', () => {
    for (const ruta of [
      '',
      '../admin-api/x',
      'a/../../x',
      '%2e%2e/x',
      '..%2f..%2fadmin-api',
      'a%2fb',
      'a\\b',
      'a%5cb',
      '.',
    ]) {
      expect(() => rutaApi(ruta)).toThrow('Ruta de la API inválida');
    }
  });
});

describe('errorDeRespuesta', () => {
  it('toma el código, el mensaje y los detalles de la API', async () => {
    const error = await errorDeRespuesta(
      Response.json(
        {
          error: 'validacion',
          mensaje: 'Revise los datos.',
          detalles: [{ campo: 'dv', mensaje: 'Mal' }, { otro: 1 }],
        },
        { status: 400 },
      ),
    );
    expect(error).toMatchObject({
      estado: 400,
      codigo: 'validacion',
      message: 'Revise los datos.',
    });
    expect(error.detalles).toEqual([{ campo: 'dv', mensaje: 'Mal' }]);
  });

  it('un 503 sin cuerpo de la API es «sin conexión»; uno con cuerpo conserva su mensaje', async () => {
    expect(await errorDeRespuesta(new Response('<html>', { status: 502 }))).toMatchObject({
      codigo: SIN_CONEXION,
    });
    expect(
      await errorDeRespuesta(
        Response.json(
          { error: 'correo_no_disponible', mensaje: 'No se pudo enviar.' },
          { status: 503 },
        ),
      ),
    ).toMatchObject({ codigo: 'correo_no_disponible', message: 'No se pudo enviar.' });
  });

  it('un 429 sin cuerpo de la API (Cloudflare) pide esperar', async () => {
    expect(await errorDeRespuesta(new Response('Too Many', { status: 429 }))).toMatchObject({
      estado: 429,
      codigo: 'demasiados_intentos',
      message: 'Demasiados intentos. Espere unos minutos e intente de nuevo.',
    });
  });
});

describe('unirSenales', () => {
  it('sin AbortSignal.any, se cancela con cualquiera de las dos', () => {
    vi.stubGlobal('AbortSignal', Object.assign(Object.create(AbortSignal), { any: undefined }));
    const a = new AbortController();
    const b = new AbortController();
    const unida = unirSenales(a.signal, b.signal);
    expect(unida.aborted).toBe(false);
    b.abort('tiempo');
    expect(unida.aborted).toBe(true);
    expect(unida.reason).toBe('tiempo');
  });
});

describe('pedirApi', () => {
  it('manda JSON al mismo origen, sin caché y con POST si hay cuerpo', async () => {
    const llamado = vi.fn(() => Promise.resolve(Response.json({ estado: 'ACCESO' })));
    vi.stubGlobal('fetch', llamado);
    await expect(pedirApi('identificar', { cuerpo: { a: 1 } })).resolves.toEqual({
      estado: 'ACCESO',
    });
    expect(llamado).toHaveBeenCalledWith(
      '/api/cliente/identificar',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        body: '{"a":1}',
      }),
    );
  });

  it('sin red lanza ErrorApi con «sin conexión»', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    const error = await pedirApi('sesion').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ErrorApi);
    expect(error).toMatchObject({ estado: 0, codigo: SIN_CONEXION });
  });

  it('leer la configuración pública no cuenta como uso de la sesión', async () => {
    reiniciarActividadEnMemoria();
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json({})));
    await pedirApi('configuracion');
    expect(ultimaActividad()).toBe(0);
    await pedirApi('sesion');
    expect(ultimaActividad()).toBeGreaterThan(0);
    reiniciarActividadEnMemoria();
  });

  it('un 204 devuelve undefined', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(null, { status: 204 })));
    await expect(pedirApi('salir', { metodo: 'POST' })).resolves.toBeUndefined();
  });
});
