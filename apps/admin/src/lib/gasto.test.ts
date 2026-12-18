import { describe, expect, it } from 'vitest';
import {
  enMoneda,
  sumarPorMoneda,
  textoTotales,
  accionEnFrase,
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
        proveedorEconomico: 'OPENAI',
        modeloEconomico: ' gpt-economico ',
      }),
    ).toEqual({
      datos: {
        topeMensualUsd: 150.5,
        alertasPct: [50, 80, 100],
        accionAlTope: 'DEGRADAR',
        economico: { proveedor: 'OPENAI', modelo: 'gpt-economico' },
      },
    });
  });

  it('sin proveedor ni modelo, el modelo económico queda vacío', () => {
    const resultado = validarPresupuesto({
      topeMensualUsd: '10',
      alertasPct: '80',
      accionAlTope: 'BLOQUEAR',
      proveedorEconomico: '',
      modeloEconomico: '  ',
    });
    expect('datos' in resultado && resultado.datos.economico).toBeNull();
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
    [{ modeloEconomico: 'gpt-mini' }, 'proveedorEconomico'],
    [{ proveedorEconomico: 'OTRO', modeloEconomico: 'gpt' }, 'proveedorEconomico'],
    [{ proveedorEconomico: 'OPENAI', modeloEconomico: '' }, 'modeloEconomico'],
    [{ proveedorEconomico: 'OPENAI', modeloEconomico: 'con espacio' }, 'modeloEconomico'],
  ])('rechaza %o', (cambio, campo) => {
    const resultado = validarPresupuesto({
      topeMensualUsd: '100',
      alertasPct: '50, 80, 100',
      accionAlTope: 'BLOQUEAR',
      proveedorEconomico: '',
      modeloEconomico: '',
      ...cambio,
    });
    expect(Object.keys('errores' in resultado ? resultado.errores : {})).toEqual([campo]);
  });
});

describe('acción al tope', () => {
  const economico = { proveedor: 'OPENAI' as const, modelo: 'gpt-economico' };
  it('dice qué hace la IA, y avisa si a DEGRADAR le falta el modelo económico', () => {
    expect(accionEnFrase({ accionAlTope: 'BLOQUEAR', economico })).toBe('detener la IA');
    expect(accionEnFrase({ accionAlTope: 'DEGRADAR', economico })).toBe(
      'seguir con el modelo económico gpt-economico hasta el doble del tope, y ahí detener la IA',
    );
    expect(accionEnFrase({ accionAlTope: 'DEGRADAR', economico: null })).toMatch(/^detener la IA/);
  });
});

it('espera cada vez más antes de reconectar, hasta 60 s', () => {
  expect([0, 1, 2, 5, 10].map(esperaReconexion)).toEqual([2_000, 4_000, 8_000, 60_000, 60_000]);
});

describe('gasto real de los proveedores (ADR-046)', () => {
  it('cada monto en su moneda, sin convertir; lo menor a un centavo no se esconde', () => {
    const normal = (t: string) => t.replace(/\s/g, ' ');
    expect(normal(enMoneda('1.260000', 'USD'))).toBe('US$ 1,26');
    expect(normal(enMoneda('805.000000', 'COP'))).toMatch(/^COP 805(,00)?$/);
    expect(normal(enMoneda('0.004000', 'USD'))).toBe('< US$ 0,01');
    expect(normal(enMoneda('2', 'ZZZ'))).toMatch(/2/);
  });

  it('varios totales se suman con «+»; sin filas, cero dólares', () => {
    const normal = (t: string) => t.replace(/\s/g, ' ');
    expect(normal(textoTotales([]))).toBe('US$ 0,00');
    expect(
      normal(
        textoTotales([
          { moneda: 'USD', monto: '2' },
          { moneda: 'USD', monto: '0.5' },
        ]),
      ),
    ).toBe('US$ 2,00 + US$ 0,50');
  });
});

describe('sumarPorMoneda', () => {
  it('suma los cobros de varios proveedores por moneda, con los dólares primero', () => {
    expect(
      sumarPorMoneda([
        [{ moneda: 'USD', monto: '4.086830' }],
        [
          { moneda: 'COP', monto: '1200.000000' },
          { moneda: 'USD', monto: '0.913170' },
        ],
        [],
      ]),
    ).toEqual([
      { moneda: 'USD', monto: '5.000000' },
      { moneda: 'COP', monto: '1200.000000' },
    ]);
  });

  it('sin cobros no inventa un total', () => {
    expect(sumarPorMoneda([[], []])).toEqual([]);
  });
});
