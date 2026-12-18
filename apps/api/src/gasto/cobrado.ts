import { type ClientePrisma, Prisma, type ProveedorIA } from '@interoffice/db';
import type { RangoDias } from './periodos.js';

/** Lo que cobraron los proveedores en un periodo, sumado por moneda (ADR-046). */
export interface CobradoDelRango {
  /** Un total por moneda, sin convertir (Google puede cobrar en pesos). */
  totales: { moneda: string; monto: string }[];
  /** Los proveedores con alguna lectura buena y hasta qué día (UTC) tienen datos. */
  leidos: { proveedor: ProveedorIA; datosHasta: string | null }[];
}

/**
 * Lo que cobraron los proveedores en los días del periodo, según su cuenta (`CostoProveedor`, que
 * llena `worker-costos`). Los proveedores cuentan por día UTC: el periodo se toma en días UTC,
 * como en «Lo que cobró cada proveedor» del gasto de la IA.
 */
export async function cobradoDelRango(
  bd: ClientePrisma,
  rango: RangoDias,
): Promise<CobradoDelRango> {
  const [totales, lecturas] = await Promise.all([
    bd.costoProveedor.groupBy({
      by: ['moneda'],
      where: {
        dia: {
          gte: new Date(`${rango.desde}T00:00:00Z`),
          lte: new Date(`${rango.hasta}T00:00:00Z`),
        },
      },
      _sum: { monto: true },
      orderBy: { moneda: 'asc' },
    }),
    bd.lecturaCosto.findMany({
      where: { leidoAt: { not: null } },
      select: { proveedor: true, datosHasta: true },
      orderBy: { proveedor: 'asc' },
    }),
  ]);
  return {
    totales: totales.map((t) => ({
      moneda: t.moneda,
      monto: (t._sum.monto ?? new Prisma.Decimal(0)).toFixed(6),
    })),
    leidos: lecturas.map((l) => ({
      proveedor: l.proveedor,
      datosHasta: l.datosHasta?.toISOString().slice(0, 10) ?? null,
    })),
  };
}
