import { TEXTO_HABEAS_DATA, VERSION_HABEAS_DATA } from '@interoffice/shared';

/**
 * Autorización de tratamiento de datos (Ley 1581 de 2012) que acepta quien se registra. El
 * texto y su versión viven en `@interoffice/shared`, que fija la huella de cada versión: la
 * API guarda la versión que la web mostró (docs/03 §28). **Es un borrador** (context/12 B5).
 */
export const AUTORIZACION_DATOS = {
  version: VERSION_HABEAS_DATA,
  /** Lo que nombra la casilla; el texto completo va debajo, visible y ligado a ella. */
  etiqueta: 'Acepto la autorización de tratamiento de datos personales',
  texto: TEXTO_HABEAS_DATA,
} as const;
