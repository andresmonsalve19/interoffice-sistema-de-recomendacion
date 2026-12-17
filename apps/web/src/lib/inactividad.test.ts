import { INACTIVIDAD_SESION_CLIENTE_MS } from '@interoffice/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pedirApi } from './api';
import {
  anotarActividad,
  AVISO_INACTIVIDAD_MS,
  CIERRE_INACTIVIDAD_MS,
  fijarMinutosSinUso,
  tiemposInactividad,
  estadoInactividad,
  horaDeCierre,
  reiniciarActividadEnMemoria,
  suscribirActividad,
  ultimaActividad,
} from './inactividad';

/** `localStorage` en memoria: las pruebas corren en Node. */
function almacenEnMemoria(): Storage {
  const datos = new Map<string, string>();
  return {
    get length() {
      return datos.size;
    },
    clear: () => datos.clear(),
    getItem: (k) => datos.get(k) ?? null,
    key: (i) => [...datos.keys()][i] ?? null,
    removeItem: (k) => void datos.delete(k),
    setItem: (k, v) => void datos.set(k, String(v)),
  };
}

let almacen: Storage;
beforeEach(() => {
  reiniciarActividadEnMemoria();
  almacen = almacenEnMemoria();
  vi.stubGlobal('window', { localStorage: almacen });
});

afterEach(() => {
  reiniciarActividadEnMemoria();
  vi.unstubAllGlobals();
});

const MINUTO = 60_000;

describe('tiempos del cierre por inactividad', () => {
  it('la web cierra antes que la API y avisa dos minutos antes de cerrar', () => {
    expect(CIERRE_INACTIVIDAD_MS).toBeLessThan(INACTIVIDAD_SESION_CLIENTE_MS);
    expect(CIERRE_INACTIVIDAD_MS).toBe(28 * MINUTO);
    expect(CIERRE_INACTIVIDAD_MS - AVISO_INACTIVIDAD_MS).toBe(2 * MINUTO);
  });

  it('con los minutos de Configuración, el mismo margen; fuera de rango no cambia nada', () => {
    expect(tiemposInactividad(30)).toEqual({
      cierre: CIERRE_INACTIVIDAD_MS,
      aviso: AVISO_INACTIVIDAD_MS,
    });
    expect(tiemposInactividad(15)).toEqual({ cierre: 13 * MINUTO, aviso: 11 * MINUTO });
    try {
      fijarMinutosSinUso(15);
      expect(estadoInactividad(1000 + 13 * MINUTO, 1000)).toBe('cerrar');
      expect(horaDeCierre(1000)).toBe(1000 + 13 * MINUTO);
      fijarMinutosSinUso(5);
      expect(horaDeCierre(1000)).toBe(1000 + 13 * MINUTO);
    } finally {
      fijarMinutosSinUso(30);
    }
  });

  it('pasa de activo a aviso y de aviso a cerrar', () => {
    const ultima = 1_000_000;
    expect(estadoInactividad(ultima + AVISO_INACTIVIDAD_MS - 1, ultima)).toBe('activo');
    expect(estadoInactividad(ultima + AVISO_INACTIVIDAD_MS, ultima)).toBe('aviso');
    expect(estadoInactividad(ultima + CIERRE_INACTIVIDAD_MS - 1, ultima)).toBe('aviso');
    expect(estadoInactividad(ultima + CIERRE_INACTIVIDAD_MS, ultima)).toBe('cerrar');
    expect(horaDeCierre(ultima)).toBe(ultima + CIERRE_INACTIVIDAD_MS);
  });

  it('sin ningún uso anotado, o con una hora futura, no cierra', () => {
    expect(estadoInactividad(Date.now(), 0)).toBe('activo');
    expect(estadoInactividad(1_000, 1_000 + 60 * MINUTO)).toBe('activo');
  });
});

describe('anotar el uso', () => {
  it('se guarda para todas las pestañas y se lee el más reciente', () => {
    anotarActividad(5_000);
    expect(ultimaActividad()).toBe(5_000);
    // Otra pestaña anotó después.
    almacen.setItem('interoffice.actividad', '9000');
    expect(ultimaActividad()).toBe(9_000);
  });

  it('ignora un valor dañado y sigue con el de esta pestaña', () => {
    anotarActividad(5_000);
    almacen.setItem('interoffice.actividad', 'abc');
    expect(ultimaActividad()).toBe(5_000);
  });

  it('sin almacenamiento cuenta el uso de esta pestaña', () => {
    vi.stubGlobal('window', {
      get localStorage(): Storage {
        throw new Error('bloqueado');
      },
    });
    anotarActividad(7_000);
    expect(ultimaActividad()).toBe(7_000);
  });

  it('avisa cuando otra pestaña anota, y solo por su clave', () => {
    const oyentes: ((e: StorageEvent) => void)[] = [];
    vi.stubGlobal('window', {
      localStorage: almacen,
      addEventListener: (_: string, f: (e: StorageEvent) => void) => oyentes.push(f),
      removeEventListener: vi.fn(),
    });
    const alCambiar = vi.fn();
    const quitar = suscribirActividad(alCambiar);
    for (const f of oyentes) f({ key: 'otra' } as StorageEvent);
    expect(alCambiar).not.toHaveBeenCalled();
    for (const f of oyentes) f({ key: 'interoffice.actividad' } as StorageEvent);
    expect(alCambiar).toHaveBeenCalledOnce();
    quitar();
  });

  it('sin almacenamiento, el uso de otra pestaña llega por el canal', async () => {
    vi.stubGlobal('window', {
      get localStorage(): Storage {
        throw new Error('bloqueado');
      },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    const alCambiar = vi.fn();
    const quitar = suscribirActividad(alCambiar);
    const otraPestana = new BroadcastChannel('interoffice.actividad');
    otraPestana.postMessage(9_000);
    otraPestana.postMessage('dañado');
    await vi.waitFor(() => expect(alCambiar).toHaveBeenCalledOnce());
    expect(ultimaActividad()).toBe(9_000);
    otraPestana.close();
    quitar();
  });
});

describe('pedirApi anota el uso', () => {
  it('cuando la API responde, también con un error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(Response.json({ error: 'x', mensaje: 'y' }, { status: 409 }))),
    );
    await expect(pedirApi('carrito')).rejects.toThrow();
    expect(ultimaActividad()).toBeGreaterThan(0);
  });

  it('no cuando no hubo respuesta ni al salir', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('sin red'))),
    );
    await expect(pedirApi('sesion')).rejects.toThrow();
    expect(ultimaActividad()).toBe(0);

    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(null, { status: 204 }))),
    );
    await pedirApi('salir', { metodo: 'POST' });
    expect(ultimaActividad()).toBe(0);
  });

  it('no con un 5xx, que la API no contó (el proxy durante un despliegue)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('Bad Gateway', { status: 502 }))),
    );
    await expect(pedirApi('carrito')).rejects.toThrow();
    expect(ultimaActividad()).toBe(0);
  });
});
