import {
  RUTA_POLITICA_DATOS,
  TEXTO_HABEAS_DATA,
  TEXTO_SEGUIMIENTO,
  VERSION_HABEAS_DATA,
  VERSION_SEGUIMIENTO,
} from '@interoffice/shared';

/**
 * Autorización de tratamiento de datos (Ley 1581 de 2012) que acepta quien se registra y, otra
 * vez, quien entra con una versión anterior. El texto y su versión viven en `@interoffice/shared`,
 * que fija la huella de cada versión: la API guarda la versión que la web mostró (docs/03 §28).
 */
export const AUTORIZACION_DATOS = {
  version: VERSION_HABEAS_DATA,
  /** Lo que nombra la casilla; el resumen va debajo y el texto completo se despliega. */
  etiqueta: 'Acepto la autorización de tratamiento de datos personales',
  resumen:
    'Interoffice usará sus datos para identificarlo, mostrarle sus precios, atender sus consultas, enviarle sus cotizaciones y analizar el uso del asesor. Lo que escriba lo procesan proveedores de inteligencia artificial en Estados Unidos.',
  /** Párrafos del texto completo. */
  parrafos: TEXTO_HABEAS_DATA.split('\n\n'),
  rutaPolitica: RUTA_POLITICA_DATOS,
} as const;

/** La casilla aparte y opcional del seguimiento comercial (context/12 B94 punto 20). */
export const SEGUIMIENTO_COMERCIAL = {
  version: VERSION_SEGUIMIENTO,
  etiqueta: 'Acepto que el área comercial me contacte (opcional)',
  texto: TEXTO_SEGUIMIENTO,
} as const;
