import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  marcarFinSesion,
  olvidarFinSesion,
  tomarAvisoFinSesion,
  tomarBorrador,
  VIGENCIA_FIN_SESION_MS,
} from './fin-sesion';

/** `sessionStorage` en memoria: las pruebas corren en Node. */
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

beforeEach(() => {
  vi.stubGlobal('window', { sessionStorage: almacenEnMemoria() });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('fin de la sesión', () => {
  it('avisa una sola vez y devuelve el borrador una sola vez', () => {
    marcarFinSesion('Busco una silla ergonómica');
    expect(tomarAvisoFinSesion()).toBe(true);
    expect(tomarAvisoFinSesion()).toBe(false);
    expect(tomarBorrador()).toBe('Busco una silla ergonómica');
    expect(tomarBorrador()).toBe('');
  });

  it('un borrador en blanco no se guarda y borra el anterior', () => {
    marcarFinSesion('Texto viejo');
    marcarFinSesion('   ');
    expect(tomarBorrador()).toBe('');
  });

  it('al salir a propósito no queda aviso ni borrador', () => {
    marcarFinSesion('Algo');
    olvidarFinSesion();
    expect(tomarAvisoFinSesion()).toBe(false);
    expect(tomarBorrador()).toBe('');
  });

  it('pasados 10 minutos no avisa ni devuelve el borrador', () => {
    vi.useFakeTimers();
    marcarFinSesion('Lo que escribió otra persona');
    vi.advanceTimersByTime(VIGENCIA_FIN_SESION_MS + 1);
    expect(tomarAvisoFinSesion()).toBe(false);
    expect(tomarBorrador()).toBe('');
  });

  it('un valor guardado a mano o dañado no se devuelve', () => {
    window.sessionStorage.setItem('interoffice.borrador', 'texto suelto');
    window.sessionStorage.setItem('interoffice.fin-sesion', '1');
    expect(tomarBorrador()).toBe('');
    expect(tomarAvisoFinSesion()).toBe(false);
  });

  it('sin almacenamiento no falla', () => {
    vi.stubGlobal('window', {
      get sessionStorage(): Storage {
        throw new Error('bloqueado');
      },
    });
    expect(() => marcarFinSesion('x')).not.toThrow();
    expect(tomarAvisoFinSesion()).toBe(false);
    expect(tomarBorrador()).toBe('');
  });
});
