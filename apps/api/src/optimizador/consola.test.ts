import { describe, expect, it } from 'vitest';
import { entero, hostDeLaBd, pideConfirmacion } from './consola.js';

describe('consola del optimizador', () => {
  it('lee enteros solo con cifras y dentro del rango', () => {
    expect(entero(undefined, 1, 10)).toBeUndefined();
    expect(entero('3', 1, 10)).toBe(3);
    for (const malo of ['0', '11', '1e1', '0x5', ' 3', '3.0', '-2', '']) {
      expect(entero(malo, 1, 10), malo).toBeNull();
    }
  });

  it('da el host de la BD sin usuario ni clave', () => {
    expect(hostDeLaBd('postgresql://usuario:clave@db.ejemplo.co:5432/bd')).toEqual({
      host: 'db.ejemplo.co',
      local: false,
    });
    expect(hostDeLaBd('postgresql://u:c@127.0.0.1:5432/bd').local).toBe(true);
    expect(hostDeLaBd('postgresql://u:c@[::1]:5432/bd')).toEqual({ host: '::1', local: true });
    expect(hostDeLaBd('no es una url')).toEqual({ host: 'desconocido', local: false });
  });

  it('pide --confirmar en producción o con una BD que no es de esta máquina', () => {
    expect(pideConfirmacion('development', 'postgresql://u:c@localhost:5432/bd')).toBe(false);
    expect(pideConfirmacion('production', 'postgresql://u:c@localhost:5432/bd')).toBe(true);
    expect(pideConfirmacion('development', 'postgresql://u:c@postgres:5432/bd')).toBe(true);
  });
});
