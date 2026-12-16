import { describe, expect, it } from 'vitest';
import {
  conIva,
  CRON_RETENCION_CONVERSACIONES,
  fechaBorradoConversacion,
  ivaDe,
  limiteBorradoHasta,
  limiteRetencionConversaciones,
  ZONA_RETENCION_CONVERSACIONES,
} from './asesor.js';

describe('IVA de los precios', () => {
  it('suma el 19 % al valor sin IVA', () => {
    expect(ivaDe(410_000)).toBe(77_900);
    expect(conIva(410_000)).toBe(487_900);
  });

  it('redondea al peso', () => {
    expect(ivaDe(1_001)).toBe(190); // 190,19
    expect(ivaDe(1_003)).toBe(191); // 190,57
    expect(conIva(0)).toBe(0);
  });
});

describe('fecha de borrado de las conversaciones', () => {
  const DIA = 24 * 60 * 60_000;
  const conHora = (texto: string) => new Date(texto);

  it('es la primera vuelta del worker (3:30 en Colombia, 8:30 UTC) después de los 90 días', () => {
    // Creada a las 10:00 UTC: cumple los 90 días a las 10:00, después de la vuelta de ese día.
    expect(fechaBorradoConversacion(conHora('2026-01-01T10:00:00Z')).toISOString()).toBe(
      '2026-04-02T08:30:00.000Z',
    );
    // Creada a las 5:00 UTC: cumple antes de la vuelta y se borra ese mismo día.
    expect(fechaBorradoConversacion(conHora('2026-01-01T05:00:00Z')).toISOString()).toBe(
      '2026-04-01T08:30:00.000Z',
    );
    // Justo a la hora de la vuelta no se borra (el worker compara sin igualdad): al día siguiente.
    expect(fechaBorradoConversacion(conHora('2026-01-01T08:30:00Z')).toISOString()).toBe(
      '2026-04-02T08:30:00.000Z',
    );
  });

  it('el worker, en esa vuelta, ya la ve vencida, y en la anterior todavía no', () => {
    for (const creada of ['2026-01-01T10:00:00Z', '2026-01-01T05:00:00Z', '2026-01-01T08:30:00Z']) {
      const fecha = fechaBorradoConversacion(conHora(creada)).getTime();
      const vencida = (vuelta: number) =>
        conHora(creada).getTime() < limiteRetencionConversaciones(vuelta).getTime();
      expect(vencida(fecha)).toBe(true);
      expect(vencida(fecha - DIA)).toBe(false);
    }
  });

  it('el worker, aunque tome el trabajo segundos tarde, borra justo lo anunciado', () => {
    // Creada 2 s después de la hora de la vuelta: el panel dice «al día siguiente».
    const creada = conHora('2026-01-01T08:30:02Z');
    const fecha = fechaBorradoConversacion(creada).getTime();
    expect(new Date(fecha).toISOString()).toBe('2026-04-02T08:30:00.000Z');
    // pg-boss toma el trabajo de la vuelta anterior 5 s tarde: todavía no la borra.
    const tarde = conHora('2026-04-01T08:30:05Z').getTime();
    expect(creada.getTime() < limiteBorradoHasta(tarde).getTime()).toBe(false);
    // Y en la vuelta anunciada, aunque también llegue tarde, sí.
    expect(creada.getTime() < limiteBorradoHasta(fecha + 60_000).getTime()).toBe(true);
  });

  it('la hora de las fechas del panel es la del cron del worker, en Colombia (UTC−5)', () => {
    const [minuto, hora] = CRON_RETENCION_CONVERSACIONES.split(' ').map(Number);
    expect(ZONA_RETENCION_CONVERSACIONES).toBe('America/Bogota');
    const fecha = fechaBorradoConversacion(conHora('2026-01-01T12:00:00Z'));
    expect(fecha.getUTCHours()).toBe(((hora ?? NaN) + 5) % 24);
    expect(fecha.getUTCMinutes()).toBe(minuto);
  });

  it('limiteBorradoHasta toma la última vuelta hasta ese momento', () => {
    const hasta = conHora('2026-04-15T12:00:00Z').getTime();
    const limite = limiteBorradoHasta(hasta).getTime();
    // La última vuelta fue el 15 a las 8:30: se habrá borrado lo creado antes del 15 menos 90 días.
    expect(limite).toBe(conHora('2026-04-15T08:30:00Z').getTime() - 90 * DIA);
    // Lo creado antes del límite tiene fecha de borrado hasta `hasta`; lo de después, no.
    expect(fechaBorradoConversacion(new Date(limite - 1)).getTime()).toBeLessThanOrEqual(hasta);
    expect(fechaBorradoConversacion(new Date(limite)).getTime()).toBeGreaterThan(hasta);
    // Antes de la vuelta del día cuenta la del día anterior.
    const temprano = conHora('2026-04-15T07:00:00Z').getTime();
    expect(limiteBorradoHasta(temprano).getTime()).toBe(
      conHora('2026-04-14T08:30:00Z').getTime() - 90 * DIA,
    );
  });
});
