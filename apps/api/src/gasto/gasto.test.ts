import { describe, expect, it } from 'vitest';
import { CupoFlujos, eventoSse } from './flujo.js';
import { Compartida } from '../comun/compartida.js';
import { periodoPorDefecto } from './gasto.service.js';
import {
  alertasAlcanzadas,
  diasDelRango,
  instantesDelRango,
  periodos,
  problemaDelRango,
  porcentajeUsado,
  proyectarMes,
  topeAlcanzado,
} from './periodos.js';

describe('periodos en la hora de Colombia', () => {
  it('a las 11 p. m. de Colombia sigue siendo el mismo día, aunque en UTC ya sea el siguiente', () => {
    const p = periodos(new Date('2026-12-16T04:30:00Z'));
    expect(p.hoy).toBe('2026-12-15');
    expect(p.inicioHoy.toISOString()).toBe('2026-12-15T05:00:00.000Z');
    expect(p.finHoy.toISOString()).toBe('2026-12-16T05:00:00.000Z');
    expect(p.mes).toBe('2026-12');
    expect(p.inicioMes.toISOString()).toBe('2026-12-01T05:00:00.000Z');
    expect(p.finMes.toISOString()).toBe('2027-01-01T05:00:00.000Z');
    expect(p.diasDelMes).toBe(31);
  });

  it('la medianoche de Colombia del día 1 ya es el mes nuevo', () => {
    const p = periodos(new Date('2027-03-01T05:00:00Z'));
    expect(p.mes).toBe('2027-03');
    expect(p.transcurrido).toBe(0);
    expect(periodos(new Date('2027-03-01T04:59:59Z')).mes).toBe('2027-02');
    expect(periodos(new Date('2027-02-10T12:00:00Z')).diasDelMes).toBe(28);
    expect(periodos(new Date('2028-02-10T12:00:00Z')).diasDelMes).toBe(29);
  });

  it('proyecta al ritmo del mes y no antes de un día completo', () => {
    expect(proyectarMes(10, { transcurrido: 0.02, diasDelMes: 30 })).toBeNull();
    expect(proyectarMes(10, { transcurrido: 0.5, diasDelMes: 30 })).toBe(20);
    expect(proyectarMes(0, { transcurrido: 0.5, diasDelMes: 30 })).toBe(0);
  });

  it('calcula el porcentaje usado y las alertas alcanzadas', () => {
    expect(porcentajeUsado(40, 100)).toBe(40);
    expect(porcentajeUsado(1, 3)).toBe(33.3);
    expect(alertasAlcanzadas(80, 100, [50, 80, 100])).toEqual([50, 80]);
    expect(alertasAlcanzadas(49.99, 100, [50, 80, 100])).toEqual([]);
    // En coma flotante 1,1 × 90 / 100 da 0,9900000000000001: un gasto de 0,99 no la alcanzaba.
    expect(alertasAlcanzadas(0.99, 1.1, [90])).toEqual([90]);
  });

  it('el tope se alcanza con el gasto exacto, no con el porcentaje redondeado', () => {
    expect(porcentajeUsado(99.96, 100)).toBe(100);
    expect(topeAlcanzado(99.96, 100)).toBe(false);
    expect(topeAlcanzado(100, 100)).toBe(true);
    expect(topeAlcanzado(120, 100)).toBe(true);
  });
});

describe('flujo del tablero', () => {
  it('limita los flujos por sesión y en total, y los suelta', () => {
    const cupo = new CupoFlujos({ maxPorSesion: 2, maxTotal: 3 });
    expect(cupo.tomar('a')).toBe(true);
    expect(cupo.tomar('a')).toBe(true);
    expect(cupo.tomar('a')).toBe(false);
    expect(cupo.tomar('b')).toBe(true);
    expect(cupo.tomar('c')).toBe(false);
    cupo.soltar('a');
    expect(cupo.tomar('c')).toBe(true);
    cupo.soltar('a');
    cupo.soltar('b');
    cupo.soltar('c');
    expect(cupo.abiertos).toBe(0);
  });

  it('comparte una consulta entre flujos mientras sigue vigente, y no guarda un error', async () => {
    const compartida = new Compartida<number>(60_000);
    let veces = 0;
    const calcular = () => Promise.resolve(++veces);
    const [a, b] = await Promise.all([
      compartida.obtener('f1', calcular),
      compartida.obtener('f1', calcular),
    ]);
    expect([a, b, veces]).toEqual([1, 1, 1]);
    // Otra llave (otra firma): se vuelve a consultar.
    expect(await compartida.obtener('f2', calcular)).toBe(2);
    const fallida = new Compartida<number>(60_000);
    await expect(fallida.obtener('f', () => Promise.reject(new Error('BD')))).rejects.toThrow();
    expect(await fallida.obtener('f', calcular)).toBe(3);
  });

  it('guarda varias llaves a la vez y saca la menos usada', async () => {
    const compartida = new Compartida<number>(60_000, 2);
    let veces = 0;
    const calcular = () => Promise.resolve(++veces);
    expect(await compartida.obtener('a', calcular)).toBe(1);
    expect(await compartida.obtener('b', calcular)).toBe(2);
    // «a» se usó de nuevo: la menos usada es «b».
    expect(await compartida.obtener('a', calcular)).toBe(1);
    expect(await compartida.obtener('c', calcular)).toBe(3);
    expect(await compartida.obtener('a', calcular)).toBe(1);
    expect(await compartida.obtener('b', calcular)).toBe(4);
  });

  it('arma un evento SSE en una sola línea de datos', () => {
    expect(eventoSse('resumen', { texto: 'a\nb' })).toBe(
      'event: resumen\ndata: {"texto":"a\\nb"}\n\n',
    );
  });
});

describe('periodos del tablero', () => {
  it('el día de Colombia va de medianoche a medianoche, cinco horas después en UTC', () => {
    expect(instantesDelRango({ desde: '2026-12-01', hasta: '2026-12-15' })).toEqual({
      inicio: new Date('2026-12-01T05:00:00.000Z'),
      fin: new Date('2026-12-16T05:00:00.000Z'),
    });
    expect(diasDelRango({ desde: '2026-12-01', hasta: '2026-12-15' })).toBe(15);
    expect(diasDelRango({ desde: '2026-02-28', hasta: '2026-03-01' })).toBe(2);
  });

  it('rechaza fechas que no existen, al revés, futuras o de más de 400 días', () => {
    const hoy = '2026-12-15';
    expect(problemaDelRango({ desde: '2026-12-01', hasta: '2026-12-15' }, hoy)).toBeNull();
    expect(problemaDelRango({ desde: '2026-02-30', hasta: '2026-03-01' }, hoy)).toMatch(/existan/);
    expect(problemaDelRango({ desde: '2026-12-1', hasta: '2026-12-15' }, hoy)).toMatch(/existan/);
    expect(problemaDelRango({ desde: '2026-12-10', hasta: '2026-12-01' }, hoy)).toMatch(/antes/);
    expect(problemaDelRango({ desde: '2026-12-01', hasta: '2026-12-16' }, hoy)).toMatch(/no han/);
    expect(problemaDelRango({ desde: '2025-11-10', hasta: '2026-12-15' }, hoy)).toMatch(/400/);
  });

  it('sin periodo: este mes hasta hoy, comparado con los mismos días del mes anterior', () => {
    expect(periodoPorDefecto({ hoy: '2026-12-15', mes: '2026-12' })).toEqual({
      rango: { desde: '2026-12-01', hasta: '2026-12-15' },
      comparar: { desde: '2026-11-01', hasta: '2026-11-15' },
    });
    // El 31 de marzo se compara con todo febrero; en enero, con diciembre del año anterior.
    expect(periodoPorDefecto({ hoy: '2027-03-31', mes: '2027-03' }).comparar).toEqual({
      desde: '2027-02-01',
      hasta: '2027-02-28',
    });
    expect(periodoPorDefecto({ hoy: '2027-01-05', mes: '2027-01' }).comparar).toEqual({
      desde: '2026-12-01',
      hasta: '2026-12-05',
    });
  });
});
