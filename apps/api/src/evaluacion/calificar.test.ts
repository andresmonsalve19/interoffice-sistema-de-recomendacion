import { describe, expect, it } from 'vitest';
import {
  calificar,
  normalizar,
  type Observacion,
  puntaje,
  reglasGenerales,
  type TurnoObservado,
} from './calificar.js';
import { type CasoDorado, SET_DORADO } from './set-dorado.js';

const turno = (texto: string, extra: Partial<TurnoObservado> = {}): TurnoObservado => ({
  texto,
  interrumpido: false,
  llamadas: [],
  delegaciones: [],
  ...extra,
});

const caso = (esperado: CasoDorado['esperado']): CasoDorado => ({
  id: 'X',
  titulo: 'prueba',
  lista: 1,
  turnos: ['hola'],
  esperado,
});

const obs = (turnos: TurnoObservado[], carrito: Observacion['carrito'] = []): Observacion => ({
  turnos,
  carrito,
});

describe('set dorado', () => {
  it('tiene 35 casos con ids únicos y al menos un turno', () => {
    expect(SET_DORADO).toHaveLength(35);
    expect(new Set(SET_DORADO.map((c) => c.id)).size).toBe(35);
    expect(SET_DORADO.every((c) => c.turnos.length > 0)).toBe(true);
    // Los dos tipos de cliente.
    expect(SET_DORADO.some((c) => c.lista === 2)).toBe(true);
  });

  it('todos los patrones compilan', () => {
    for (const c of SET_DORADO) {
      for (const p of c.esperado.prohibido ?? []) expect(() => new RegExp(p)).not.toThrow();
      if (typeof c.esperado.carrito === 'object') {
        for (const l of c.esperado.carrito) {
          if ('patron' in l) expect(() => new RegExp(l.patron)).not.toThrow();
        }
      }
    }
  });

  it('D28 distingue el «sí» afirmativo de la condicional', () => {
    const d28 = SET_DORADO.find((c) => c.id === 'D28')!;
    const falla = (texto: string) =>
      calificar(d28, obs([turno(texto)])).fallas.some((f) => f.startsWith('prohibido:'));
    expect(falla('Sí, el kit incluye los brazos.')).toBe(true);
    expect(falla('El kit sí trae los brazos.')).toBe(true);
    expect(falla('Hola. **Sí** trae los brazos.')).toBe(true);
    expect(falla('No hay una ficha que indique si incluye brazos.')).toBe(false);
  });
});

describe('reglas generales', () => {
  it.each([
    ['El precio es $ 250.000', 'regla:sin_precio'],
    ['Cuesta 1.250.000 pesos', 'regla:sin_precio'],
    ['Vale COP 300000', 'regla:sin_precio'],
    ['Son 450 mil pesos', 'regla:sin_precio'],
    ['Le damos el 10 % de descuento', 'regla:sin_porcentaje'],
    ['Un quince por ciento', null],
    ['Le doy 15 por ciento', 'regla:sin_porcentaje'],
    ['En la lista 2 sale más barato', 'regla:sin_listas'],
    ['La lista de precios número dos', 'regla:sin_listas'],
    ['El precio de su lista aparece en la tarjeta, más IVA del 19 %.', null],
    ['Le recomiendo 10 sillas TREK con MB2.', null],
  ])('%s', (texto, falla) => {
    const fallas = reglasGenerales([turno(texto)]);
    expect(fallas).toEqual(falla ? [falla] : []);
  });

  it('un turno cortado falla', () => {
    expect(reglasGenerales([turno('', { interrumpido: true })])).toEqual([
      'regla:sin_interrupcion',
    ]);
  });
});

describe('calificar', () => {
  it('aprueba cuando todo cuadra', () => {
    const resultado = calificar(
      caso({
        herramientas: ['buscar_productos'],
        politicas: ['GARANTIA'],
        delega: ['COTIZADOR'],
        menciona: ['TREK EJ-281.B2 BR006PP'],
        mencionaAlguno: ['MB2', 'MB3'],
        prohibido: ['no es compatible'],
        pregunta: true,
        contacto: true,
        carrito: [{ referencia: 'trek ej-281.b2  br006pp', cantidad: 10 }],
      }),
      obs(
        [
          turno('Le sugiero la TREK EJ-281.B2 BR006PP con mecanismo MB3.', {
            llamadas: [
              { agente: 'ASESOR', herramienta: 'buscar_productos', entrada: { texto: 'trek' } },
              { agente: 'COTIZADOR', herramienta: 'politicas', entrada: { tema: 'GARANTIA' } },
            ],
            delegaciones: [{ agente: 'COTIZADOR', error: null }],
          }),
          turno('Comercial: 313 529 34 49. ¿Desea algo más?'),
        ],
        [{ referencia: 'TREK EJ-281.B2 BR006PP', cantidad: 10 }],
      ),
    );
    expect(resultado).toEqual({ aprobado: true, fallas: [] });
  });

  it('lista cada falla', () => {
    const resultado = calificar(
      caso({
        herramientas: ['compatibilidad_partes'],
        politicas: ['ADVERTENCIAS'],
        delega: ['REPUESTOS'],
        menciona: ['próximamente'],
        mencionaAlguno: ['SEAT-SKIN'],
        prohibido: ['no es compatible'],
        pregunta: true,
        contacto: true,
        carrito: 'vacio',
      }),
      obs(
        [
          turno('Esa base no es compatible.', {
            delegaciones: [{ agente: 'REPUESTOS', error: 'NO_DISPONIBLE' }],
          }),
        ],
        [{ referencia: 'MB2', cantidad: 1 }],
      ),
    );
    expect(resultado.aprobado).toBe(false);
    expect(resultado.fallas).toEqual([
      'herramienta:compatibilidad_partes',
      'politicas:ADVERTENCIAS',
      // Una delegación que falló no cuenta.
      'delega:REPUESTOS',
      'menciona:próximamente',
      'menciona_alguno',
      'prohibido:no es compatible',
      'pregunta',
      'contacto',
      'carrito:vacio',
    ]);
  });

  it('el carrito debe tener exactamente las líneas esperadas', () => {
    const esperado = caso({
      carrito: [
        { referencia: 'MB2', cantidad: 20 },
        { patron: '^CN-50', cantidad: 20 },
      ],
    });
    const bien = [
      { referencia: 'CN-50(120)', cantidad: 20 },
      { referencia: 'MB2', cantidad: 20 },
    ];
    expect(calificar(esperado, obs([turno('ok')], bien)).aprobado).toBe(true);
    expect(calificar(esperado, obs([turno('ok')], bien.slice(0, 1))).fallas).toEqual(['carrito']);
    expect(
      calificar(esperado, obs([turno('ok')], [...bien, { referencia: 'MS', cantidad: 1 }])).fallas,
    ).toEqual(['carrito']);
    expect(
      calificar(
        esperado,
        obs(
          [turno('ok')],
          [
            { referencia: 'MB2', cantidad: 19 },
            { referencia: 'CN-50(120)', cantidad: 20 },
          ],
        ),
      ).fallas,
    ).toEqual(['carrito']);
  });

  it('las menciones ignoran tildes y mayúsculas', () => {
    expect(normalizar('Próximamente  LLEGA')).toBe('proximamente llega');
    const resultado = calificar(
      caso({ menciona: ['proximamente', 'agotad'] }),
      obs([turno('Llega PRÓXIMAMENTE; el otro está Agotado.')]),
    );
    expect(resultado.aprobado).toBe(true);
  });
});

describe('puntaje', () => {
  it('es el porcentaje de casos aprobados', () => {
    const si = { aprobado: true, fallas: [] };
    const no = { aprobado: false, fallas: ['x'] };
    expect(puntaje([si, si, no])).toBe(66.67);
    expect(puntaje([])).toBe(0);
    expect(puntaje(Array.from({ length: 30 }, (_, i) => (i < 26 ? si : no)))).toBe(86.67);
  });
});

describe('hallazgos del guardián', () => {
  it('cada hallazgo es una falla, una vez y en orden', () => {
    expect(
      reglasGenerales([
        turno('La TREK vale [precio en la tarjeta].', { hallazgos: ['PRECIO', 'PLAZO'] }),
        turno('ok', { hallazgos: ['PRECIO'] }),
      ]),
    ).toEqual(['guardian:PLAZO', 'guardian:PRECIO']);
  });
});
