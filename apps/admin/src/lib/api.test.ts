import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  conReautenticacion,
  ErrorPanel,
  errorDeRespuesta,
  mensajeDe,
  pedirApi,
  REAUTENTICACION_CANCELADA,
  rutaApi,
  SIN_CONEXION,
} from './api';

function respuestaJson(estado: number, cuerpo: unknown): Response {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('rutaApi', () => {
  it('pone el prefijo del mismo origen', () => {
    expect(rutaApi('auth/login')).toBe('/admin-api/auth/login');
    expect(rutaApi('/auth/sesion')).toBe('/admin-api/auth/sesion');
  });

  it('no deja salir de /admin-api', () => {
    expect(() => rutaApi('../api/cliente')).toThrow();
    expect(() => rutaApi('auth/../../x')).toThrow();
    expect(() => rutaApi('')).toThrow();
  });
});

describe('pedirApi', () => {
  it('manda JSON, la cookie del mismo origen y el token CSRF', async () => {
    const fetchFalso = vi.fn().mockResolvedValue(respuestaJson(200, { ok: true }));
    vi.stubGlobal('fetch', fetchFalso);

    await expect(pedirApi('cuenta/contrasena', { cuerpo: { a: 1 }, csrf: 'tok' })).resolves.toEqual(
      {
        ok: true,
      },
    );

    const [url, init] = fetchFalso.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/admin-api/cuenta/contrasena');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('same-origin');
    expect(init.cache).toBe('no-store');
    expect(init.body).toBe('{"a":1}');
    expect(init.headers).toMatchObject({
      'Content-Type': 'application/json',
      'X-CSRF-Token': 'tok',
    });
  });

  it('un GET no lleva cuerpo ni token si no hay', async () => {
    const fetchFalso = vi.fn().mockResolvedValue(respuestaJson(200, {}));
    vi.stubGlobal('fetch', fetchFalso);
    await pedirApi('auth/sesion');
    const [, init] = fetchFalso.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(init.headers).not.toHaveProperty('X-CSRF-Token');
    expect(init.headers).not.toHaveProperty('Content-Type');
  });

  it('204 devuelve undefined', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    await expect(pedirApi('auth/logout', { metodo: 'POST' })).resolves.toBeUndefined();
  });

  it('un error de la API conserva código, mensaje y detalles', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        respuestaJson(400, {
          error: 'solicitud_invalida',
          mensaje: 'Datos inválidos.',
          detalles: [{ campo: 'nueva', mensaje: 'Corta.' }, { raro: 1 }],
        }),
      ),
    );
    const error = await pedirApi('x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ErrorPanel);
    expect(error).toMatchObject({
      estado: 400,
      codigo: 'solicitud_invalida',
      message: 'Datos inválidos.',
      detalles: [{ campo: 'nueva', mensaje: 'Corta.' }],
    });
  });

  it('sin red: sin_conexion', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(pedirApi('x')).rejects.toMatchObject({ estado: 0, codigo: SIN_CONEXION });
  });

  it('una cancelación sigue siendo AbortError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new DOMException('Abortado', 'AbortError')));
    await expect(pedirApi('x')).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('errorDeRespuesta', () => {
  it('HTML de un proxy caído: sin_conexion', async () => {
    const error = await errorDeRespuesta(new Response('<html>', { status: 502 }));
    expect(error.codigo).toBe(SIN_CONEXION);
  });

  it('otro cuerpo raro: mensaje genérico, sin mostrar el cuerpo', async () => {
    const error = await errorDeRespuesta(new Response('pila interna', { status: 500 }));
    expect(error.codigo).toBe('error_desconocido');
    expect(error.message).not.toContain('pila');
  });
});

describe('mensajeDe', () => {
  it('no muestra el mensaje de un error que no es de la API', () => {
    expect(mensajeDe(new Error('detalle interno'))).not.toContain('interno');
  });
});

describe('conReautenticacion', () => {
  const pideReautenticacion = new ErrorPanel(403, 'reautenticacion_requerida', 'Confirme.');

  it('sin error no abre el diálogo', async () => {
    const reautenticar = vi.fn();
    await expect(conReautenticacion(() => Promise.resolve(1), reautenticar)).resolves.toBe(1);
    expect(reautenticar).not.toHaveBeenCalled();
  });

  it('pide reautenticación y repite la acción una vez', async () => {
    const accion = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(pideReautenticacion)
      .mockResolvedValueOnce('hecho');
    const reautenticar = vi.fn().mockResolvedValue(true);
    await expect(conReautenticacion(accion, reautenticar)).resolves.toBe('hecho');
    expect(accion).toHaveBeenCalledTimes(2);
    expect(reautenticar).toHaveBeenCalledTimes(1);
  });

  it('no repite más de una vez', async () => {
    const accion = vi.fn<() => Promise<string>>().mockRejectedValue(pideReautenticacion);
    const reautenticar = vi.fn().mockResolvedValue(true);
    await expect(conReautenticacion(accion, reautenticar)).rejects.toBe(pideReautenticacion);
    expect(accion).toHaveBeenCalledTimes(2);
  });

  it('si la persona cancela, no repite y avisa', async () => {
    const accion = vi.fn<() => Promise<string>>().mockRejectedValue(pideReautenticacion);
    await expect(conReautenticacion(accion, () => Promise.resolve(false))).rejects.toMatchObject({
      codigo: REAUTENTICACION_CANCELADA,
    });
    expect(accion).toHaveBeenCalledTimes(1);
  });

  it('otros errores pasan sin abrir el diálogo', async () => {
    const otro = new ErrorPanel(401, 'credenciales_invalidas', 'No.');
    const reautenticar = vi.fn();
    await expect(conReautenticacion(() => Promise.reject(otro), reautenticar)).rejects.toBe(otro);
    expect(reautenticar).not.toHaveBeenCalled();
  });
});
