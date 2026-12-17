import { describe, expect, it } from 'vitest';
import { agrupar, type CotizacionesDeCliente, percentil } from './grupos.js';

const cliente = (c: Partial<CotizacionesDeCliente>): CotizacionesDeCliente => ({
  valorTotal: 0,
  cotizacionesTotal: 0,
  valorReciente: 0,
  cotizacionesRecientes: 0,
  diasDesdePrimera: 400,
  diasDesdeUltima: 400,
  ...c,
});

describe('grupos de «Mejores clientes» (B94 punto 21)', () => {
  it('percentil por rango más cercano', () => {
    expect(percentil([10, 20, 30, 40], 0.75)).toBe(30);
    expect(percentil([5], 0.75)).toBe(5);
    expect(percentil([], 0.75)).toBe(Number.POSITIVE_INFINITY);
  });

  it('alto valor, en riesgo, nuevo y ocasional', () => {
    const grupos = agrupar([
      // Dos cotizaciones recientes y el mayor valor reciente: alto valor.
      cliente({
        valorTotal: 9_000_000,
        cotizacionesTotal: 4,
        valorReciente: 5_000_000,
        cotizacionesRecientes: 2,
        diasDesdePrimera: 200,
        diasDesdeUltima: 3,
      }),
      // Una sola reciente, aunque alta: no es alto valor; su primera fue hace 10 días: nuevo.
      cliente({
        valorTotal: 4_000_000,
        cotizacionesTotal: 1,
        valorReciente: 4_000_000,
        cotizacionesRecientes: 1,
        diasDesdePrimera: 10,
        diasDesdeUltima: 10,
      }),
      // Cotizaba mucho y lleva 60 días sin volver: en riesgo.
      cliente({ valorTotal: 20_000_000, cotizacionesTotal: 6, diasDesdeUltima: 60 }),
      // Poco y hace tiempo: ocasional.
      cliente({ valorTotal: 300_000, cotizacionesTotal: 1, diasDesdeUltima: 90 }),
    ]);
    expect(grupos).toEqual(['ALTO', 'NUEVO', 'RIESGO', 'OCASIONAL']);
  });
});
