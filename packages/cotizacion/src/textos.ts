import {
  CORREO_COMERCIAL,
  type MotivoConfirmacion,
  numeroVisible,
  pesos,
  TELEFONOS_COMERCIAL,
} from '@interoffice/shared';
import type { DatosCotizacion } from './datos.js';

const FECHA = new Intl.DateTimeFormat('es-CO', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'America/Bogota',
});

/** «13 de diciembre de 2026», en la hora de Colombia (el servidor puede estar en otra zona). */
export function fechaCotizacion(fecha: Date): string {
  return FECHA.format(fecha);
}

/** Sin decir cuánto stock hay (context/12 B45). */
const MOTIVOS: Record<MotivoConfirmacion, string> = {
  SOBRE_STOCK: 'Comercial confirma la cantidad disponible.',
  AGOTADO: 'Agotado: comercial confirma la disponibilidad.',
  PROXIMAMENTE: 'Próximamente: comercial confirma la disponibilidad.',
};

export function textoMotivo(motivo: MotivoConfirmacion): string {
  return MOTIVOS[motivo];
}

export const NOTA_CONFIRMACION =
  '* Línea sujeta a confirmación de comercial antes de la orden de compra.';

/** Nombre del adjunto: «cotizacion-000123.pdf». */
export function nombreArchivo(numero: number): string {
  return `cotizacion-${numeroVisible(numero)}.pdf`;
}

/**
 * El correo que acompaña el PDF: texto plano, sin el nombre del cliente ni enlaces (docs/03
 * §9). Los montos son los de la BD, los mismos del adjunto.
 */
export function correoCotizacion(datos: DatosCotizacion): { asunto: string; texto: string } {
  const numero = numeroVisible(datos.numero);
  const confirmar = datos.lineas.some((l) => l.motivo !== null);
  return {
    asunto: `Su cotización N.º ${numero} de Interoffice`,
    texto: [
      `Adjuntamos la cotización N.º ${numero} que pidió en el asesor de Interoffice.`,
      '',
      `Subtotal: ${pesos(datos.totales.subtotal)}`,
      `IVA ${datos.ivaPorcentaje} %: ${pesos(datos.totales.iva)}`,
      `Total: ${pesos(datos.totales.total)}`,
      ...(confirmar ? ['', 'Algunas líneas están sujetas a confirmación de comercial.'] : []),
      '',
      'Para hacer el pedido, envíe la orden de compra como indican las condiciones comerciales',
      `del PDF, o comuníquese con comercial: ${TELEFONOS_COMERCIAL.join(' o ')}, ${CORREO_COMERCIAL}.`,
      '',
      'Si usted no pidió esta cotización, ignore este correo.',
    ].join('\n'),
  };
}
