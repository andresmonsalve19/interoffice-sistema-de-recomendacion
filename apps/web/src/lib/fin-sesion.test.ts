import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  marcarFinSesion,
  olvidarFinSesion,
  tomarAvisoFinSesion,
  tomarBorrador,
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
