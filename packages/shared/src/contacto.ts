/**
 * Contacto de comercial de Interoffice, copiado de context/01 tal como está en el catálogo. Lo
 * usan los prompts de los agentes y la web del cliente (salida a una persona).
 */
export const TELEFONOS_COMERCIAL = ['313 529 34 49', '314 594 89 23'] as const;

export const CORREO_COMERCIAL = 'comercial@interoffice.com.co';

/**
 * El número con su indicativo y solo dígitos: 573135293449. Sin `+` es de Colombia; con `+`, el
 * indicativo es el que trae.
 */
export function numeroInternacional(telefono: string): string {
  const digitos = telefono.replace(/\D/g, '');
  if (telefono.trim().startsWith('+')) return digitos;
  return `57${digitos.replace(/^57(?=\d{10}$)/, '')}`;
}

/** Enlace para llamar, con el indicativo y sin espacios. */
export function enlaceTelefono(telefono: string): string {
  return `tel:+${numeroInternacional(telefono)}`;
}

/**
 * Enlace para escribir por WhatsApp (los mismos celulares, context/01), con el mensaje ya escrito.
 * En el computador abre WhatsApp Web; en el celular, `wa.me`, que abre la aplicación (WhatsApp Web
 * no funciona en el navegador de un teléfono).
 */
export function enlaceWhatsApp(
  telefono: string,
  { texto = '', web = false }: { texto?: string; web?: boolean } = {},
): string {
  const numero = numeroInternacional(telefono);
  const mensaje = encodeURIComponent(texto);
  if (web) {
    return `https://web.whatsapp.com/send?phone=${numero}${mensaje ? `&text=${mensaje}` : ''}`;
  }
  return `https://wa.me/${numero}${mensaje ? `?text=${mensaje}` : ''}`;
}

/** Lo que se puede poner en el texto de WhatsApp (Configuración → Empresa y contacto). */
export const VARIABLES_WHATSAPP = ['nombre', 'cotizacion'] as const;

/** El mensaje con que el cliente abre WhatsApp (decisión del usuario, 2026-12-21). */
export const TEXTO_WHATSAPP =
  'Hola, soy {nombre}. Vengo del asesor virtual de Interoffice y necesito hablar con un asesor. ' +
  'Mi cotización es la N.º {cotizacion}.';

/**
 * El mensaje de WhatsApp con los datos del cliente. La parte de la frase que lleva un dato que no
 * hay (sin sesión, sin cotización) se quita entera: «Hola, soy {nombre}. Vengo…» queda «Hola.
 * Vengo…».
 */
export function mensajeWhatsApp(
  plantilla: string,
  datos: { nombre?: string | null; cotizacion?: string | null },
): string {
  const valores: Record<string, string | null | undefined> = { ...datos };
  const partes: string[] = [];
  // Se parte la plantilla, no el resultado: un nombre como «INTER S.A.S.» no se corta.
  for (const parte of plantilla.trim().split(/(?<=[.,;:!?])\s+/)) {
    const claves = [...parte.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]!);
    if (claves.some((clave) => !valores[clave])) {
      const anterior = partes.at(-1);
      if (anterior && /[.!?]$/.test(parte))
        partes[partes.length - 1] = anterior.replace(/[,;:]$/, '.');
      continue;
    }
    partes.push(
      parte
        .replace(/\{([a-z_]+)\}/g, (_, clave: string) => valores[clave] ?? '')
        .replace(/\.\.$/, '.'),
    );
  }
  return partes.join(' ');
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
