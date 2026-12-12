import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type ArchivoDescargado,
  conReautenticacion,
  ErrorPanel,
  errorDeRespuesta,
  mensajeDe,
  nombreDeAdjunto,
  pedirApi,
  pedirConSesion,
  REAUTENTICACION_CANCELADA,
  rutaApi,
  segmento,
  type SesionPedido,
  sesionPerdida,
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
    expect(() => rutaApi('./auth')).toThrow();
  });

  it('no deja salir con puntos codificados ni barras invertidas (el navegador los normaliza)', () => {
    expect(() => rutaApi('productos/%2e%2e/auth/logout-todas')).toThrow();
    expect(() => rutaApi('%2e%2e/healthz')).toThrow();
    expect(() => rutaApi('productos/.%2E/x')).toThrow();
    expect(() => rutaApi('auth\\..\\..\\ingresar')).toThrow();
    expect(() => rutaApi('productos/%5c..')).toThrow();
  });

  it('acepta la consulta y valores codificados con segmento()', () => {
    expect(rutaApi('productos?q=a..b')).toBe('/admin-api/productos?q=a..b');
    expect(rutaApi(`productos/${segmento('A/B 1')}`)).toBe('/admin-api/productos/A%2FB%201');
  });
});

describe('segmento', () => {
  it('codifica el valor como un solo segmento', () => {
    expect(segmento('x/../y')).toBe('x%2F..%2Fy');
    expect(segmento(42)).toBe('42');
  });

  it('rechaza vacío, . y ..', () => {
    expect(() => segmento('')).toThrow();
    expect(() => segmento('.')).toThrow();
    expect(() => segmento('..')).toThrow();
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

  it('una cancelación de quien pidió sigue siendo AbortError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new DOMException('Abortado', 'AbortError')));
    const control = new AbortController();
    control.abort();
    await expect(pedirApi('x', { senal: control.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  it('se corta por tiempo: sin_conexion, y en un cambio pide revisar si quedó hecho', async () => {
    const corte = new DOMException('Tiempo', 'TimeoutError');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(corte));
    await expect(pedirApi('x')).rejects.toMatchObject({
      codigo: SIN_CONEXION,
      message: expect.stringContaining('a tiempo') as unknown,
    });
    await expect(pedirApi('x', { metodo: 'POST' })).rejects.toMatchObject({
      message: expect.stringContaining('quedó hecho') as unknown,
    });
  });

  it('sube un archivo tal cual, con su tipo', async () => {
    const fetchFalso = vi.fn().mockResolvedValue(respuestaJson(202, { id: 'x' }));
    vi.stubGlobal('fetch', fetchFalso);
    const datos = new Blob(['xlsx']);
    await pedirApi('importaciones', {
      archivo: { datos, tipo: 'application/x-prueba' },
      csrf: 't',
    });
    const [, init] = fetchFalso.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe('POST');
    expect(init.body).toBe(datos);
    expect(init.headers).toMatchObject({ 'Content-Type': 'application/x-prueba' });
  });

  it('descarga un archivo con el nombre de la API', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('datos', {
          status: 200,
          headers: { 'Content-Disposition': 'attachment; filename="plantilla-stock.xlsx"' },
        }),
      ),
    );
    const archivo = await pedirApi<ArchivoDescargado>('importaciones/plantillas/stock', {
      formato: 'archivo',
    });
    expect(archivo.nombre).toBe('plantilla-stock.xlsx');
    expect(await archivo.datos.text()).toBe('datos');
  });

  it('cada petición lleva un límite de tiempo', async () => {
    const fetchFalso = vi.fn().mockResolvedValue(respuestaJson(200, {}));
    vi.stubGlobal('fetch', fetchFalso);
    await pedirApi('x');
    const [, init] = fetchFalso.mock.calls[0] as [string, RequestInit];
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});

describe('nombreDeAdjunto', () => {
  it('lee un nombre simple', () => {
    expect(nombreDeAdjunto('attachment; filename="lista-1.xlsx"')).toBe('lista-1.xlsx');
  });

  it('rechaza rutas, nombres raros o la cabecera ausente', () => {
    expect(nombreDeAdjunto('attachment; filename="../x.xlsx"')).toBeNull();
    expect(nombreDeAdjunto('attachment; filename="a/b.xlsx"')).toBeNull();
    expect(nombreDeAdjunto('attachment')).toBeNull();
    expect(nombreDeAdjunto(null)).toBeNull();
  });

  it('solo acepta un Excel', () => {
    expect(nombreDeAdjunto('attachment; filename="plantilla.html"')).toBeNull();
    expect(nombreDeAdjunto('attachment; filename="x.exe"')).toBeNull();
    expect(nombreDeAdjunto('attachment; filename="x.xlsx.exe"')).toBeNull();
  });
});

describe('errorDeRespuesta', () => {
  it('408 del servidor (subida lenta): mensaje propio', async () => {
    const error = await errorDeRespuesta(new Response('', { status: 408 }));
    expect(error.codigo).toBe('tiempo_agotado');
    expect(error.message).toMatch(/tardó demasiado/);
  });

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

describe('sesionPerdida', () => {
  it('solo la sesión que la API ya no reconoce', () => {
    expect(sesionPerdida(new ErrorPanel(401, 'no_autenticado', ''))).toBe(true);
    expect(sesionPerdida(new ErrorPanel(401, 'segundo_factor_pendiente', ''))).toBe(true);
    // La contraseña actual errada al cambiarla es 401, pero la sesión sigue.
    expect(sesionPerdida(new ErrorPanel(401, 'credenciales_invalidas', ''))).toBe(false);
    expect(sesionPerdida(new Error('x'))).toBe(false);
  });
});

describe('pedirConSesion', () => {
  function sesionFalsa(token: string) {
    const sesion = {
      token,
      csrf: () => sesion.token,
      refrescar: vi.fn<() => Promise<void>>(() => Promise.resolve()),
      reautenticar: vi.fn<(accion?: string) => Promise<boolean>>(() => Promise.resolve(true)),
      alResponder: vi.fn<() => void>(),
    };
    return sesion satisfies SesionPedido;
  }
  const cabecerasDe = (fetchFalso: ReturnType<typeof vi.fn>, llamada: number) =>
    (fetchFalso.mock.calls[llamada] as [string, RequestInit])[1].headers;

  it('manda el token vigente y avisa que la API respondió', async () => {
    const fetchFalso = vi.fn().mockResolvedValue(respuestaJson(200, { ok: 1 }));
    vi.stubGlobal('fetch', fetchFalso);
    const sesion = sesionFalsa('t1');
    await expect(pedirConSesion('x', { metodo: 'POST' }, sesion)).resolves.toEqual({ ok: 1 });
    expect(cabecerasDe(fetchFalso, 0)).toMatchObject({ 'X-CSRF-Token': 't1' });
    expect(sesion.alResponder).toHaveBeenCalledTimes(1);
  });

  it('csrf_invalido (otra pestaña rotó la sesión): refresca el token y repite una vez', async () => {
    const fetchFalso = vi
      .fn()
      .mockResolvedValueOnce(respuestaJson(403, { error: 'csrf_invalido', mensaje: 'Recargue.' }))
      .mockResolvedValueOnce(respuestaJson(200, { ok: 1 }));
    vi.stubGlobal('fetch', fetchFalso);
    const sesion = sesionFalsa('viejo');
    sesion.refrescar.mockImplementation(() => {
      sesion.token = 'nuevo';
      return Promise.resolve();
    });
    await expect(pedirConSesion('x', { metodo: 'POST' }, sesion)).resolves.toEqual({ ok: 1 });
    expect(cabecerasDe(fetchFalso, 1)).toMatchObject({ 'X-CSRF-Token': 'nuevo' });
  });

  it('csrf_invalido sin token nuevo: no repite', async () => {
    const fetchFalso = vi
      .fn()
      .mockResolvedValue(respuestaJson(403, { error: 'csrf_invalido', mensaje: 'Recargue.' }));
    vi.stubGlobal('fetch', fetchFalso);
    await expect(pedirConSesion('x', { metodo: 'POST' }, sesionFalsa('t'))).rejects.toMatchObject({
      codigo: 'csrf_invalido',
    });
    expect(fetchFalso).toHaveBeenCalledTimes(1);
  });

  it('no_autenticado de una petición que salió antes de rotar la sesión: repite', async () => {
    const sesion = sesionFalsa('viejo');
    const fetchFalso = vi
      .fn()
      .mockImplementationOnce(() => {
        sesion.token = 'nuevo'; // la reautenticación terminó mientras la petición viajaba
        return Promise.resolve(respuestaJson(401, { error: 'no_autenticado', mensaje: 'No.' }));
      })
      .mockResolvedValueOnce(respuestaJson(200, { ok: 1 }));
    vi.stubGlobal('fetch', fetchFalso);
    await expect(pedirConSesion('x', {}, sesion)).resolves.toEqual({ ok: 1 });
  });

  it('no_autenticado con el mismo token: la sesión se perdió', async () => {
    const fetchFalso = vi
      .fn()
      .mockResolvedValue(respuestaJson(401, { error: 'no_autenticado', mensaje: 'No.' }));
    vi.stubGlobal('fetch', fetchFalso);
    await expect(pedirConSesion('x', {}, sesionFalsa('t'))).rejects.toMatchObject({
      codigo: 'no_autenticado',
    });
    expect(fetchFalso).toHaveBeenCalledTimes(1);
  });

  it('reautenticación: le dice al diálogo qué acción es y repite con el token nuevo', async () => {
    const fetchFalso = vi
      .fn()
      .mockResolvedValueOnce(
        respuestaJson(403, { error: 'reautenticacion_requerida', mensaje: 'Confirme.' }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchFalso);
    const sesion = sesionFalsa('antes');
    sesion.reautenticar.mockImplementation(() => {
      sesion.token = 'despues';
      return Promise.resolve(true);
    });
    await pedirConSesion(
      'cuenta/contrasena',
      { cuerpo: {}, accion: 'cambiar la contraseña' },
      sesion,
    );
    expect(sesion.reautenticar).toHaveBeenCalledWith('cambiar la contraseña');
    expect(cabecerasDe(fetchFalso, 1)).toMatchObject({ 'X-CSRF-Token': 'despues' });
  });
});
