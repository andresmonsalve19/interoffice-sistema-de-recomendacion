/**
 * Datos del tablero del Inicio (docs/11 etapas 8 y 9, ADR-043) que comparten la API, el worker
 * y el panel.
 */

/**
 * Correos al día del plan gratuito de Brevo, según el diseño del panel. Provisional
 * (context/12 B94 punto 19): el saldo exacto lo da Brevo; esto es el total del día para el
 * porcentaje.
 */
export const CUPO_DIARIO_CORREOS = 300;

/** Al pasar este porcentaje del cupo del día, aviso en el panel y un correo a los admins. */
export const PCT_AVISO_CUPO_CORREOS = 80;

/** Cola del worker que lee el saldo de Brevo cada 15 minutos (hora de Colombia). */
export const COLA_CUPO_CORREOS = 'correo.cupo-brevo';
