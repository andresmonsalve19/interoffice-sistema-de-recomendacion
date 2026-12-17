import { DESFASE_COLOMBIA_MS } from '../comun/fecha-colombia.js';

export { DESFASE_COLOMBIA_MS, ZONA_HORARIA } from '../comun/fecha-colombia.js';
export {
  alertasAlcanzadas,
  TECHO_DEGRADAR,
  techoDegradar,
  topeAlcanzado,
} from '@interoffice/shared';

/** Días y meses del tablero de gasto (4.5) en la hora de Colombia (`comun/fecha-colombia`). */
const DIA_MS = 24 * 60 * 60_000;

export interface Periodos {
  /** El día en Colombia, `AAAA-MM-DD`. */
  hoy: string;
  /** El mes en Colombia, `AAAA-MM`. */
  mes: string;
  inicioHoy: Date;
  finHoy: Date;
  inicioMes: Date;
  finMes: Date;
  diasDelMes: number;
  /** Fracción del mes que ya pasó (de 0 a 1). */
  transcurrido: number;
}

const dos = (n: number) => String(n).padStart(2, '0');

export function periodos(ahora: Date): Periodos {
  const local = new Date(ahora.getTime() - DESFASE_COLOMBIA_MS);
  const anio = local.getUTCFullYear();
  const mes = local.getUTCMonth();
  const dia = local.getUTCDate();
  const inicioHoy = new Date(Date.UTC(anio, mes, dia) + DESFASE_COLOMBIA_MS);
  const inicioMes = new Date(Date.UTC(anio, mes, 1) + DESFASE_COLOMBIA_MS);
  const finMes = new Date(Date.UTC(anio, mes + 1, 1) + DESFASE_COLOMBIA_MS);
  return {
    hoy: `${anio}-${dos(mes + 1)}-${dos(dia)}`,
    mes: `${anio}-${dos(mes + 1)}`,
    inicioHoy,
    finHoy: new Date(inicioHoy.getTime() + DIA_MS),
    inicioMes,
    finMes,
    diasDelMes: new Date(Date.UTC(anio, mes + 1, 0)).getUTCDate(),
    transcurrido:
      (ahora.getTime() - inicioMes.getTime()) / (finMes.getTime() - inicioMes.getTime()),
  };
}

/**
 * Proyección lineal del gasto del mes: lo gastado al ritmo de lo que va del mes. Antes de un día
 * completo no hay base para estimar: devuelve null.
 */
export function proyectarMes(costoMes: number, p: Pick<Periodos, 'transcurrido' | 'diasDelMes'>) {
  if (p.transcurrido * p.diasDelMes < 1) return null;
  return redondearUsd(costoMes / p.transcurrido);
}

/** Dólares con 6 decimales, como `UsageEvent.costoUsd`. */
export function redondearUsd(valor: number): number {
  return Math.round(valor * 1e6) / 1e6;
}

/** Porcentaje del tope usado, con un decimal. */
export function porcentajeUsado(costoMes: number, topeUsd: number): number {
  return topeUsd > 0 ? Math.round((costoMes / topeUsd) * 1000) / 10 : 0;
}

/** Días que puede abarcar un periodo del tablero: «Este año» y «Últimos 90 días» caben. */
export const MAX_DIAS_PERIODO = 400;

/** Un periodo de días enteros de Colombia, de `desde` a `hasta` (los dos incluidos). */
export interface RangoDias {
  desde: string;
  hasta: string;
}

/** Medianoche de Colombia del día `AAAA-MM-DD`, como instante UTC. */
export function inicioDelDia(dia: string): Date {
  const [anio, mes, d] = dia.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(anio, mes - 1, d) + DESFASE_COLOMBIA_MS);
}

/** Si `AAAA-MM-DD` es un día que existe (no `2026-02-30`). */
export function esDia(dia: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return false;
  const [anio, mes, d] = dia.split('-').map(Number) as [number, number, number];
  const fecha = new Date(Date.UTC(anio, mes - 1, d));
  return (
    fecha.getUTCFullYear() === anio && fecha.getUTCMonth() === mes - 1 && fecha.getUTCDate() === d
  );
}

/** Cuántos días tiene el periodo, contando los dos extremos. */
export function diasDelRango(rango: RangoDias): number {
  return (
    Math.round(
      (inicioDelDia(rango.hasta).getTime() - inicioDelDia(rango.desde).getTime()) / DIA_MS,
    ) + 1
  );
}

/** Los instantes del periodo: desde la medianoche de `desde` hasta la del día después de `hasta`. */
export function instantesDelRango(rango: RangoDias): { inicio: Date; fin: Date } {
  return {
    inicio: inicioDelDia(rango.desde),
    fin: new Date(inicioDelDia(rango.hasta).getTime() + DIA_MS),
  };
}

/**
 * Por qué un periodo no sirve, o `null`: días que existen, en orden, sin días futuros (en
 * Colombia) y de máximo `MAX_DIAS_PERIODO` días.
 */
export function problemaDelRango(rango: RangoDias, hoy: string): string | null {
  if (!esDia(rango.desde) || !esDia(rango.hasta)) return 'Use fechas AAAA-MM-DD que existan.';
  if (rango.desde > rango.hasta) return 'El primer día debe ir antes del último.';
  if (rango.hasta > hoy) return 'El periodo no puede incluir días que no han pasado.';
  if (diasDelRango(rango) > MAX_DIAS_PERIODO) {
    return `El periodo puede tener máximo ${MAX_DIAS_PERIODO} días.`;
  }
  return null;
}
