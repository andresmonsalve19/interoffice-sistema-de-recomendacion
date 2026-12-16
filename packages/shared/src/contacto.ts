/**
 * Contacto de comercial de Interoffice, copiado de context/01 tal como está en el catálogo. Lo
 * usan los prompts de los agentes y la web del cliente (salida a una persona).
 */
export const TELEFONOS_COMERCIAL = ['313 529 34 49', '314 594 89 23'] as const;

export const CORREO_COMERCIAL = 'comercial@interoffice.com.co';

/** Número para `tel:` (con el indicativo de Colombia), sin espacios. */
export function enlaceTelefono(telefono: string): string {
  return `tel:+57${telefono.replace(/\s/g, '')}`;
}

/** Enlace para escribir por WhatsApp (los mismos celulares, context/01). */
export function enlaceWhatsApp(telefono: string): string {
  return `https://wa.me/57${telefono.replace(/\s/g, '')}`;
}

/** Horario de atención de comercial, literal de context/01 (un renglón por grupo de días). */
export const HORARIO_COMERCIAL = [
  'Lunes a jueves 7:30 a. m.–12:00 m. y 1:00–5:30 p. m.',
  'Viernes 7:30 a. m.–12:00 m. y 1:00–4:30 p. m.',
] as const;

/** Razón social, bodega y sitio web, como en la ficha de context/01 (para la cotización en PDF). */
export const RAZON_SOCIAL = 'COMERCIALIZADORA INTEROFFICE S.A.S.';
export const DIRECCION_BODEGA = 'Calle 77 #73-20, Barranquilla';
export const SITIO_WEB = 'www.interoffice.com.co';
