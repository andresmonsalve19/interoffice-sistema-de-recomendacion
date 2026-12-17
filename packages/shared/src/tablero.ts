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

/**
 * Versiones de la autorización de datos (`VERSION_HABEAS_DATA`) que cubren el análisis del uso
 * del asesor y el seguimiento comercial. Solo con una de ellas aceptada se guardan el cliente y la
 * conversación en los cambios del carrito y en los clics en «Hablar con un asesor» (Ley 1581,
 * finalidad; decisión del usuario, context/12 B94 punto 20). Vacía hasta que llegue el texto
 * nuevo: mientras tanto esos datos se guardan sin saber de quién son.
 */
export const VERSIONES_AUTORIZACION_CON_SEGUIMIENTO: readonly string[] = [];

/**
 * El usuario asume el riesgo legal de usar con nombre los datos del tablero antes de la
 * autorización nueva (context/12 B94 punto 21): con `true`, los cambios del carrito y los clics
 * se guardan con el cliente y la conversación aunque no haya aceptado una versión de
 * `VERSIONES_AUTORIZACION_CON_SEGUIMIENTO`. Al llegar el texto aprobado, vuelve a `false`.
 */
export const SEGUIMIENTO_RIESGO_ASUMIDO = true;

/** Tope de cambios del carrito guardados en 24 horas: un abuso no llena el disco (ADR-043). */
export const TOPE_EVENTOS_CARRITO_DIA = 20_000;
