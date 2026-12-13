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

/** El dueño de lo escrito: el cliente A, activo ahora mismo. */
const A = () => ({ etiqueta: 'aaaa', actividad: Date.now() });

describe('fin de la sesión', () => {
  it('avisa una sola vez y devuelve el borrador una sola vez al mismo cliente', () => {
    marcarFinSesion('Busco una silla ergonómica', A());
    expect(tomarAvisoFinSesion()).toBe(true);
    expect(tomarAvisoFinSesion()).toBe(false);
    expect(tomarBorrador('aaaa')).toBe('Busco una silla ergonómica');
    expect(tomarBorrador('aaaa')).toBe('');
  });

  it('el borrador de un cliente no pasa a otro ni a un visitante sin registro', () => {
    marcarFinSesion('Mi celular es 3001234567', A());
    expect(tomarBorrador('bbbb')).toBe('');
    // Ya se leyó: tampoco queda para después.
    expect(tomarBorrador('aaaa')).toBe('');
    marcarFinSesion('Otro texto', A());
    expect(tomarBorrador(null)).toBe('');
  });

  it('sin cliente registrado se avisa, pero no se guarda el borrador', () => {
    marcarFinSesion('Texto de un visitante', { etiqueta: null, actividad: Date.now() });
    expect(tomarAvisoFinSesion()).toBe(true);
    expect(window.sessionStorage.getItem('interoffice.borrador')).toBeNull();
  });

  it('un borrador en blanco no se guarda y borra el anterior', () => {
    marcarFinSesion('Texto viejo', A());
    marcarFinSesion('   ', A());
    expect(tomarBorrador('aaaa')).toBe('');
  });

  it('al salir a propósito no queda aviso ni borrador', () => {
    marcarFinSesion('Algo', A());
    olvidarFinSesion();
    expect(tomarAvisoFinSesion()).toBe(false);
    expect(tomarBorrador('aaaa')).toBe('');
  });

  it('pasados 10 minutos no avisa ni devuelve el borrador', () => {
    vi.useFakeTimers();
    marcarFinSesion('Lo que escribió otra persona', A());
    vi.advanceTimersByTime(VIGENCIA_FIN_SESION_MS + 1);
    expect(tomarAvisoFinSesion()).toBe(false);
    expect(tomarBorrador('aaaa')).toBe('');
  });

  it('los 10 minutos cuentan desde lo último que hizo la persona, no desde el aviso', () => {
    vi.useFakeTimers();
    const actividad = Date.now();
    // La web nota el fin de la sesión horas después de la última tecla.
    vi.advanceTimersByTime(3 * 60 * 60 * 1000);
    marcarFinSesion('Escrito hace horas', { etiqueta: 'aaaa', actividad });
    expect(tomarAvisoFinSesion()).toBe(true);
    expect(tomarBorrador('aaaa')).toBe('');
  });

  it('un valor guardado a mano o dañado no se devuelve', () => {
    const s = window.sessionStorage;
    const lejano = String(Date.now() + 100 * VIGENCIA_FIN_SESION_MS);
    const casos = [
      'texto suelto',
      JSON.stringify({ hasta: lejano, etiqueta: 'aaaa', texto: 'Sin vencer nunca' }),
      JSON.stringify({
        hasta: String(Date.now() + 1000),
        etiqueta: 'aaaa',
        texto: 'x'.repeat(5000),
      }),
      JSON.stringify({ hasta: String(Date.now() + 1000), etiqueta: 'aaaa', texto: 'a\u0000b' }),
      JSON.stringify({ hasta: String(Date.now() + 1000), texto: 'Sin etiqueta' }),
    ];
    for (const valor of casos) {
      s.setItem('interoffice.borrador', valor);
      expect(tomarBorrador('aaaa')).toBe('');
    }
    s.setItem('interoffice.fin-sesion', '1');
    expect(tomarAvisoFinSesion()).toBe(false);
    s.setItem('interoffice.fin-sesion', lejano);
    expect(tomarAvisoFinSesion()).toBe(false);
  });

  it('sin almacenamiento no falla', () => {
    vi.stubGlobal('window', {
      get sessionStorage(): Storage {
        throw new Error('bloqueado');
      },
    });
    expect(() => marcarFinSesion('x', A())).not.toThrow();
    expect(tomarAvisoFinSesion()).toBe(false);
    expect(tomarBorrador('aaaa')).toBe('');
  });
});
