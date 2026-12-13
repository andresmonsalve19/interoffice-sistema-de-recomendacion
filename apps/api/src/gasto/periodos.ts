import { DESFASE_COLOMBIA_MS } from '../comun/fecha-colombia.js';

export { DESFASE_COLOMBIA_MS, ZONA_HORARIA } from '../comun/fecha-colombia.js';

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

/**
 * Los umbrales de alerta (en %) que el gasto del mes ya alcanzó. Compara en micro-dólares
 * enteros: en coma flotante, un gasto justo en el umbral podía quedar por debajo.
 */
export function alertasAlcanzadas(
  costoMes: number,
  topeUsd: number,
  alertasPct: readonly number[],
) {
  const gasto = Math.round(costoMes * 1e6);
  return alertasPct.filter((pct) => gasto >= Math.round(topeUsd * pct * 1e4));
}

/** ¿El gasto del mes llegó al tope? Sin redondear el porcentaje (99,96 % no es el tope). */
export function topeAlcanzado(costoMes: number, topeUsd: number): boolean {
  // Un tope de 0 o negativo no es un tope (la API exige al menos 1 dólar): no detiene la IA.
  if (!(topeUsd > 0)) return false;
  return Math.round(costoMes * 1e6) >= Math.round(topeUsd * 1e6);
}

/**
 * Con `DEGRADAR`, el modelo económico sigue gastando pasado el tope; al llegar a este múltiplo
 * del tope la IA se detiene igual, como con `BLOQUEAR` (provisional, context/12 B51).
 */
export const TECHO_DEGRADAR = 2;

/** El techo duro de `DEGRADAR` en dólares: `TECHO_DEGRADAR` veces el tope. */
export function techoDegradar(topeUsd: number): number {
  return redondearUsd(topeUsd * TECHO_DEGRADAR);
}
