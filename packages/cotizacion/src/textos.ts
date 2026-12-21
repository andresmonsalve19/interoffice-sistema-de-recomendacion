import {
  type MotivoConfirmacion,
  NOTA_CONFIRMACION,
  numeroVisible,
  pesos,
  rellenarCorreo,
  telefonoConNombre,
  valoresOriginales,
  type ValoresAjustes,
} from '@interoffice/shared';
import { type DatosCotizacion, presentacionOriginal } from './datos.js';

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

/** Sin decir cuánto stock hay (context/12 B45). Los textos son los de Configuración (ADR-042). */
export function textoMotivo(
  motivo: MotivoConfirmacion,
  textos: Pick<
    ValoresAjustes<'cotizacion'>,
    'textoSobreStock' | 'textoAgotado' | 'textoProximamente'
  > = valoresOriginales('cotizacion'),
): string {
  switch (motivo) {
    case 'SOBRE_STOCK':
      return textos.textoSobreStock;
    case 'AGOTADO':
      return textos.textoAgotado;
    case 'PROXIMAMENTE':
      return textos.textoProximamente;
  }
}

export { NOTA_CONFIRMACION };

/** Nombre del adjunto: «cotizacion-000123.pdf». */
export function nombreArchivo(numero: number): string {
  return `cotizacion-${numeroVisible(numero)}.pdf`;
}

/**
 * El correo que acompaña el PDF: texto plano, sin el nombre del cliente ni enlaces (docs/03
 * §9). Los montos son los de la BD, los mismos del adjunto. El asunto y el texto son los de
 * Configuración (ADR-042); con los originales queda igual que antes.
 */
export function correoCotizacion(datos: DatosCotizacion): { asunto: string; texto: string } {
  const { empresa, correo } = datos.presentacion ?? presentacionOriginal();
  const confirmar = datos.lineas.some((l) => l.motivo !== null);
  const valores = {
    numero: numeroVisible(datos.numero),
    subtotal: pesos(datos.totales.subtotal),
    iva_porcentaje: String(datos.ivaPorcentaje),
    iva: pesos(datos.totales.iva),
    total: pesos(datos.totales.total),
    nota_confirmacion: confirmar ? 'Algunas líneas están sujetas a confirmación de comercial.' : '',
    telefonos: empresa.asesores.map(telefonoConNombre).join(' o '),
    correo_comercial: empresa.correoComercial,
  };
  return {
    asunto: rellenarCorreo(correo.asuntos[0] ?? '', valores),
    texto: rellenarCorreo(correo.cuerpo, valores),
  };
}
