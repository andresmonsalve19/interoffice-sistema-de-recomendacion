/**
 * Reglas del presupuesto de la IA que comparten la API (tablero y tope, ADR-014 y ADR-020) y el
 * worker (alertas por correo, tarea 8.5). Comparan en micro-dólares enteros: en coma flotante,
 * un gasto justo en el umbral podía quedar por debajo.
 */

/**
 * Bogotá está en UTC−5 todo el año (sin horario de verano desde 1993): el desfase fijo evita
 * depender de la zona del servidor, que en Docker es UTC.
 */
export const DESFASE_COLOMBIA_MS = 5 * 60 * 60_000;

/** El mes en Colombia de un instante: `AAAA-MM` y sus límites (inicio incluido, fin excluido). */
export function mesEnColombia(ahora: Date): { mes: string; inicioMes: Date; finMes: Date } {
  const local = new Date(ahora.getTime() - DESFASE_COLOMBIA_MS);
  const anio = local.getUTCFullYear();
  const mes = local.getUTCMonth();
  return {
    mes: `${anio}-${String(mes + 1).padStart(2, '0')}`,
    inicioMes: new Date(Date.UTC(anio, mes, 1) + DESFASE_COLOMBIA_MS),
    finMes: new Date(Date.UTC(anio, mes + 1, 1) + DESFASE_COLOMBIA_MS),
  };
}

/** Los umbrales de alerta (en %) que el gasto del mes ya alcanzó. */
export function alertasAlcanzadas(
  costoMes: number,
  topeUsd: number,
  alertasPct: readonly number[],
): number[] {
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

/** El techo duro de `DEGRADAR` en dólares (6 decimales): `TECHO_DEGRADAR` veces el tope. */
export function techoDegradar(topeUsd: number): number {
  return Math.round(topeUsd * TECHO_DEGRADAR * 1e6) / 1e6;
}

/** La cola del worker que revisa el gasto del mes y avisa a los admins (tarea 8.5, ADR-034). */
export const COLA_ALERTAS_GASTO = 'gasto.alertas';
