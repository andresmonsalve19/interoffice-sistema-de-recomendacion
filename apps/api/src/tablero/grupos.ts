/**
 * Los grupos de «Mejores clientes» del tablero (etapa 9, ADR-044; reglas provisionales de
 * context/12 B94 punto 21):
 * - **Alto valor:** 2 o más cotizaciones en los últimos 30 días y un valor de esos 30 días entre
 *   el 25 % más alto de los clientes que cotizaron en ellos.
 * - **En riesgo:** lo cumplían antes (2 o más cotizaciones en total y un valor total entre el
 *   25 % más alto) y llevan más de 45 días sin cotizar.
 * - **Nuevos:** su primera cotización fue en los últimos 30 días.
 * - **Ocasionales:** los demás que cotizaron.
 */
export const REGLAS_GRUPOS = {
  diasRecientes: 30,
  minCotizaciones: 2,
  percentilAlto: 0.75,
  diasRiesgo: 45,
} as const;

export type Grupo = 'ALTO' | 'RIESGO' | 'NUEVO' | 'OCASIONAL';

/** Lo que el tablero sabe de las cotizaciones de un cliente (valores sin IVA, en pesos). */
export interface CotizacionesDeCliente {
  valorTotal: number;
  cotizacionesTotal: number;
  valorReciente: number;
  cotizacionesRecientes: number;
  /** Días desde la primera y desde la última cotización. */
  diasDesdePrimera: number;
  diasDesdeUltima: number;
}

/**
 * El valor del percentil `p` (0 a 1) de una lista, con el método del rango más cercano: el menor
 * valor que deja al menos `p` de la lista por debajo o igual. `Infinity` si está vacía.
 */
export function percentil(valores: readonly number[], p: number): number {
  if (valores.length === 0) return Number.POSITIVE_INFINITY;
  const orden = [...valores].sort((a, b) => a - b);
  const posicion = Math.max(1, Math.ceil(p * orden.length));
  return orden[posicion - 1] ?? Number.POSITIVE_INFINITY;
}

/** El grupo de cada cliente, en el mismo orden. */
export function agrupar(clientes: readonly CotizacionesDeCliente[]): Grupo[] {
  const r = REGLAS_GRUPOS;
  const corteReciente = percentil(
    clientes.filter((c) => c.cotizacionesRecientes > 0).map((c) => c.valorReciente),
    r.percentilAlto,
  );
  const corteTotal = percentil(
    clientes.map((c) => c.valorTotal),
    r.percentilAlto,
  );
  return clientes.map((c) => {
    if (c.cotizacionesRecientes >= r.minCotizaciones && c.valorReciente >= corteReciente) {
      return 'ALTO';
    }
    if (
      c.diasDesdeUltima > r.diasRiesgo &&
      c.cotizacionesTotal >= r.minCotizaciones &&
      c.valorTotal >= corteTotal
    ) {
      return 'RIESGO';
    }
    if (c.diasDesdePrimera <= r.diasRecientes) return 'NUEVO';
    return 'OCASIONAL';
  });
}
