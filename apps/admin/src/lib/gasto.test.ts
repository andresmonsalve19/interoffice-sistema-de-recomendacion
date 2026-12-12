import { describe, expect, it } from 'vitest';
import {
  esperaReconexion,
  LectorSse,
  nivelPresupuesto,
  nombreDia,
  nombreMes,
  usd,
  validarPresupuesto,
} from './gasto';

describe('LectorSse', () => {
  it('arma los eventos aunque lleguen partidos en cualquier punto', () => {
    const flujo =
      'retry: 5000\n\n: latido\n\nevent: resumen\ndata: {"a":1}\n\nevent: fin\r\ndata: {"motivo":"renovar"}\r\n\r\n';
    for (let corte = 1; corte < flujo.length; corte++) {
      const lector = new LectorSse();
      const eventos = [
        ...lector.agregar(flujo.slice(0, corte)),
        ...lector.agregar(flujo.slice(corte)),
      ];
      expect(eventos).toEqual([
        { evento: 'resumen', datos: '{"a":1}' },
        { evento: 'fin', datos: '{"motivo":"renovar"}' },
      ]);
    }
  });

  it('une varias líneas de datos e ignora comentarios, campos ajenos y eventos sin datos', () => {
    const lector = new LectorSse();
    expect(
      lector.agregar('event: vacio\n\nid: 3\ndata:uno\ndata: dos\n: nota\n\ndata\n\n'),
    ).toEqual([
      { evento: 'message', datos: 'uno\ndos' },
      { evento: 'message', datos: '' },
    ]);
  });

  it('no guarda sin tope una línea que nunca termina', () => {
    const lector = new LectorSse();
    expect(() => lector.agregar('data: ' + 'x'.repeat(LectorSse.MAX_PENDIENTE))).toThrow();
  });

  it('tampoco acumula sin tope muchas líneas `data:` de un evento que no termina', () => {
    const lector = new LectorSse();
    const linea = `data: ${'x'.repeat(1023)}\n`;
    expect(() => {
      for (let i = 0; i < 1100; i++) lector.agregar(linea);
    }).toThrow();
  });
});

describe('formato', () => {
  it('muestra dólares como en Colombia, con más decimales bajo un dólar', () => {
    expect(usd(1234.5)).toMatch(/1\.234,50/);
    expect(usd(0.0012)).toMatch(/0,0012/);
    expect(usd(0)).toMatch(/0,00/);
  });

  it('nombra el mes y el día', () => {
    expect(nombreMes('2031-05')).toBe('mayo de 2031');
    expect(nombreDia('2031-12-01')).toBe('1 de diciembre');
    expect(nombreMes('raro')).toBe('raro');
  });
});

describe('nivelPresupuesto', () => {
  it('el tope pesa más que las alertas', () => {
    expect(nivelPresupuesto({ topeAlcanzado: false, alertasAlcanzadas: [] })).toBe('normal');
    expect(nivelPresupuesto({ topeAlcanzado: false, alertasAlcanzadas: [50, 80] })).toBe('alerta');
    expect(nivelPresupuesto({ topeAlcanzado: true, alertasAlcanzadas: [50, 80, 100] })).toBe(
      'tope',
    );
    // 99,96 de 100 redondea a «100 %», pero no es el tope: decide la API, sin redondear.
    expect(nivelPresupuesto({ topeAlcanzado: false, alertasAlcanzadas: [50, 80] })).toBe('alerta');
  });
});

describe('validarPresupuesto', () => {
  it('acepta coma decimal y ordena las alertas', () => {
    expect(
      validarPresupuesto({
        topeMensualUsd: ' 150,5 ',
        alertasPct: '80, 50 %;100',
        accionAlTope: 'DEGRADAR',
      }),
    ).toEqual({
      datos: { topeMensualUsd: 150.5, alertasPct: [50, 80, 100], accionAlTope: 'DEGRADAR' },
    });
  });

  it.each([
    [{ topeMensualUsd: '1.500,00' }, 'topeMensualUsd'],
    [{ topeMensualUsd: '0,5' }, 'topeMensualUsd'],
    [{ topeMensualUsd: '100001' }, 'topeMensualUsd'],
    [{ topeMensualUsd: '10,123' }, 'topeMensualUsd'],
    [{ alertasPct: '' }, 'alertasPct'],
    [{ alertasPct: '0, 50' }, 'alertasPct'],
    [{ alertasPct: '50, 101' }, 'alertasPct'],
    [{ alertasPct: '50.5' }, 'alertasPct'],
    [{ alertasPct: '50, 50' }, 'alertasPct'],
    [{ alertasPct: '10, 20, 30, 40, 50, 60' }, 'alertasPct'],
    [{ accionAlTope: '' as const }, 'accionAlTope'],
  ])('rechaza %o', (cambio, campo) => {
    const resultado = validarPresupuesto({
      topeMensualUsd: '100',
      alertasPct: '50, 80, 100',
      accionAlTope: 'BLOQUEAR',
      ...cambio,
    });
    expect(Object.keys('errores' in resultado ? resultado.errores : {})).toEqual([campo]);
  });
});

it('espera cada vez más antes de reconectar, hasta 60 s', () => {
  expect([0, 1, 2, 5, 10].map(esperaReconexion)).toEqual([2_000, 4_000, 8_000, 60_000, 60_000]);
});
