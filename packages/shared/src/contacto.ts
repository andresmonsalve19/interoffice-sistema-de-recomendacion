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
