import type { ClientePrisma } from '@interoffice/db';
import { type MotivoConfirmacion, type TotalesCotizacion } from '@interoffice/shared';

/** Una línea del PDF: la copia que guardó la cotización, no el producto de hoy. */
export interface LineaPdf {
  codigo: string | null;
  referencia: string;
  descripcion: string;
  cantidad: number;
  /** COP sin IVA por unidad. */
  precioUnit: number;
  motivo: MotivoConfirmacion | null;
}

/** Lo que el PDF y el correo muestran de una cotización. */
export interface DatosCotizacion {
  id: string;
  numero: number;
  fecha: Date;
  ivaPorcentaje: number;
  /** Solo si la sesión verificó el código del correo (ADR-010). */
  cliente: { nombre: string; documento: string; correo: string } | null;
  lineas: LineaPdf[];
  totales: TotalesCotizacion;
}

const TIPO_DOCUMENTO = { CC: 'C.C.', NIT: 'NIT', CE: 'C.E.' } as const;

/** «NIT 900123456-7» o «C.C. 1234567». */
export function documentoVisible(
  tipo: keyof typeof TIPO_DOCUMENTO,
  documento: string,
  dv: number | null,
): string {
  return `${TIPO_DOCUMENTO[tipo]} ${documento}${dv === null ? '' : `-${dv}`}`;
}

/**
 * La cotización tal como se guardó (tarea 6.3). Los montos salen de la BD, de la copia hecha al
 * cotizar con la lista de la sesión (CLAUDE.md regla 4): ni el PDF ni el correo los recalculan.
 * `null` si no existe.
 */
export async function cargarCotizacion(
  bd: ClientePrisma,
  id: string,
): Promise<DatosCotizacion | null> {
  const fila = await bd.quote.findUnique({
    where: { id },
    select: {
      id: true,
      numero: true,
      createdAt: true,
      ivaPorcentaje: true,
      subtotal: true,
      iva: true,
      total: true,
      enviadaA: true,
      cliente: {
        select: { nombre: true, tipoDoc: true, documento: true, dv: true, email: true },
      },
      items: {
        orderBy: [{ orden: 'asc' }, { id: 'asc' }],
        select: {
          codigo: true,
          referencia: true,
          descripcion: true,
          cantidad: true,
          precioUnit: true,
          motivoConfirmacion: true,
        },
      },
    },
  });
  if (!fila) return null;
  return {
    id: fila.id,
    numero: fila.numero,
    fecha: fila.createdAt,
    ivaPorcentaje: fila.ivaPorcentaje,
    cliente: fila.cliente
      ? {
          nombre: fila.cliente.nombre,
          documento: documentoVisible(
            fila.cliente.tipoDoc,
            fila.cliente.documento,
            fila.cliente.dv,
          ),
          // El correo al que se envió, no el de hoy: el cliente pudo cambiarlo después.
          correo: fila.enviadaA[0] ?? fila.cliente.email,
        }
      : null,
    lineas: fila.items.map((i) => ({
      codigo: i.codigo,
      referencia: i.referencia,
      descripcion: i.descripcion,
      cantidad: i.cantidad,
      precioUnit: i.precioUnit,
      motivo: i.motivoConfirmacion,
    })),
    totales: { subtotal: Number(fila.subtotal), iva: Number(fila.iva), total: Number(fila.total) },
  };
}
