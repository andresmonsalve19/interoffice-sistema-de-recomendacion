import { RUTA_POLITICA_DATOS, VERSION_HABEAS_DATA } from '@interoffice/shared';

/**
 * Autorización de tratamiento de datos (Ley 1581 de 2012) que acepta quien se registra. El texto y
 * su versión los edita el panel y llegan de la API (`useTextosLegales`, ADR-051): la API guarda la
 * versión que la web mostró (docs/03 §28).
 */
export const AUTORIZACION_DATOS = {
  /** Lo que nombra la casilla; el resumen va debajo y el texto completo se despliega. */
  etiqueta: 'Acepto la autorización de tratamiento de datos personales',
  rutaPolitica: RUTA_POLITICA_DATOS,
} as const;

const RESUMEN_ORIGINAL =
  'Interoffice usará sus datos para identificarlo, mostrarle sus precios, atender sus consultas, enviarle sus cotizaciones y analizar el uso del asesor. Lo que escriba lo procesan proveedores de inteligencia artificial en Estados Unidos.';

/**
 * El resumen de la casilla es del texto original. Con un texto cambiado en el panel podría decir
 * otra cosa: ahí solo invita a leerlo.
 */
export function resumenAutorizacion(version: string | null): string {
  return version === VERSION_HABEAS_DATA
    ? RESUMEN_ORIGINAL
    : 'Lea la autorización completa antes de aceptarla.';
}

/** La casilla aparte y opcional del seguimiento comercial (context/12 B94 punto 20). */
export const SEGUIMIENTO_COMERCIAL = {
  etiqueta: 'Acepto que el área comercial me contacte (opcional)',
} as const;

/** Cuando el texto cambió con la página abierta: se muestra el nuevo y se acepta otra vez. */
export const TEXTO_CAMBIO =
  'El texto de la autorización cambió mientras lo leía. Ya está el nuevo: léalo y acéptelo de nuevo.';
