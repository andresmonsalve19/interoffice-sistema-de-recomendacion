import { describe, expect, it } from 'vitest';
import {
  anteriorDe,
  cubosDeGasto,
  diasDe,
  esDia,
  pasoDelEje,
  rangoDe,
  semanasDelMes,
  textoCambio,
  textoHoy,
  textoProyeccion,
  textoRango,
  textoRangoConDias,
} from './periodo-gasto';

const HOY = '2026-12-15'; // martes

describe('periodos rápidos', () => {
  it('terminan hoy y la semana empieza el lunes', () => {
    expect(rangoDe('hoy', HOY)).toEqual({ desde: HOY, hasta: HOY });
    expect(rangoDe('ayer', HOY)).toEqual({ desde: '2026-12-14', hasta: '2026-12-14' });
    expect(rangoDe('d7', HOY)).toEqual({ desde: '2026-12-09', hasta: HOY });
    expect(rangoDe('semana', HOY)).toEqual({ desde: '2026-12-14', hasta: HOY });
    expect(rangoDe('semPas', HOY)).toEqual({ desde: '2026-12-07', hasta: '2026-12-13' });
    expect(rangoDe('mes', HOY)).toEqual({ desde: '2026-12-01', hasta: HOY });
    expect(rangoDe('mesPas', HOY)).toEqual({ desde: '2026-11-01', hasta: '2026-11-30' });
    expect(rangoDe('mesPas', '2027-01-04')).toEqual({ desde: '2026-12-01', hasta: '2026-12-31' });
    expect(rangoDe('anio', HOY)).toEqual({ desde: '2026-01-01', hasta: HOY });
    expect(diasDe(rangoDe('d90', HOY))).toBe(90);
  });

  it('se comparan como el diseño', () => {
    expect(anteriorDe('mes', rangoDe('mes', HOY))).toEqual({
      desde: '2026-11-01',
      hasta: '2026-11-15',
    });
    // El 31 de marzo contra todo febrero.
    expect(anteriorDe('mes', { desde: '2027-03-01', hasta: '2027-03-31' })).toEqual({
      desde: '2027-02-01',
      hasta: '2027-02-28',
    });
    expect(anteriorDe('mesPas', rangoDe('mesPas', HOY))).toEqual({
      desde: '2026-10-01',
      hasta: '2026-10-31',
    });
    expect(anteriorDe('d7', rangoDe('d7', HOY))).toEqual({
      desde: '2026-12-02',
      hasta: '2026-12-08',
    });
  });
});

describe('textos de las fechas', () => {
  it('escribe los periodos como el diseño', () => {
    expect(textoRango({ desde: '2026-12-01', hasta: HOY })).toBe('1 dic – 15 dic 2026');
    expect(textoRango({ desde: '2025-12-20', hasta: '2026-01-02' })).toBe(
      '20 dic 2025 – 2 ene 2026',
    );
    expect(textoRangoConDias({ desde: '2026-12-01', hasta: HOY })).toBe(
      '1 dic – 15 dic 2026 · 15 días',
    );
    expect(textoRangoConDias({ desde: HOY, hasta: HOY })).toBe('15 dic 2026');
    expect(textoHoy(HOY)).toBe('Hoy, martes 15');
    expect(esDia('2026-02-30')).toBe(false);
    expect(esDia('2026-02-28')).toBe(true);
  });

  it('da el cambio frente al periodo anterior sin dividir entre cero', () => {
    const antes = { desde: '2026-11-01', hasta: '2026-11-15' };
    expect(textoCambio(34.8, 30, antes)).toBe('+16 % frente a 1 nov – 15 nov 2026');
    expect(textoCambio(20, 40, antes)).toBe('−50 % frente a 1 nov – 15 nov 2026');
    expect(textoCambio(5, 0, antes)).toBe('Sin gasto en 1 nov – 15 nov 2026');
  });

  it('dice cuándo se pasaría el tope a este ritmo', () => {
    const base = { transcurrido: 0.5, diasDelMes: 30, mes: '2026-11' };
    expect(textoProyeccion({ ...base, gastoMes: 40, proyeccion: 80, tope: 60 })).toBe(
      'Pasaría el tope hacia el 23 de noviembre.',
    );
    expect(textoProyeccion({ ...base, gastoMes: 20, proyeccion: 40, tope: 60 })).toMatch(
      /por debajo/,
    );
    expect(textoProyeccion({ ...base, gastoMes: 61, proyeccion: 122, tope: 60 })).toMatch(
      /Ya se llegó/,
    );
    expect(textoProyeccion({ ...base, gastoMes: 1, proyeccion: null, tope: 60 })).toMatch(/pronto/);
  });
});

describe('gráfico y calendario', () => {
  it('agrupa por día, semana o mes, con 0 en los días sin gasto', () => {
    const dias = cubosDeGasto(
      { desde: '2026-12-13', hasta: HOY },
      [{ dia: HOY, costoUsd: 2 }],
      HOY,
    );
    expect(dias.modo).toBe('día');
    expect(dias.cubos.map((c) => [c.desde, c.valor, c.hoy])).toEqual([
      ['2026-12-13', 0, false],
      ['2026-12-14', 0, false],
      [HOY, 2, true],
    ]);
    expect(dias.cubos[0]?.eje).toBe('13 dic');
    const semanas = cubosDeGasto(rangoDe('d90', HOY), [], HOY);
    expect(semanas.modo).toBe('semana');
    expect(semanas.cubos).toHaveLength(13);
    const meses = cubosDeGasto(rangoDe('anio', HOY), [{ dia: '2026-03-02', costoUsd: 1.5 }], HOY);
    expect(meses.modo).toBe('mes');
    expect(meses.cubos).toHaveLength(12);
    expect(meses.cubos[2]).toMatchObject({ valor: 1.5, etiqueta: 'marzo 2026', eje: 'mar 2026' });
  });

  it('elige un paso del eje que cubre el valor más alto en 4 pasos', () => {
    expect(pasoDelEje(3.6)).toBe(1);
    expect(pasoDelEje(0.03)).toBe(0.01);
    expect(pasoDelEje(70)).toBe(20);
  });

  it('arma las semanas del mes de lunes a domingo', () => {
    // Diciembre de 2026 empieza un martes.
    const semanas = semanasDelMes(2026 * 12 + 11);
    expect(semanas[0]).toEqual([
      null,
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
    ]);
    expect(semanas.at(-1)?.[3]).toBe('2026-12-31');
  });
});
