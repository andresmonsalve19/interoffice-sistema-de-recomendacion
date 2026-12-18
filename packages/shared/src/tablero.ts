import { VERSION_SEGUIMIENTO } from './identificacion.js';

/**
 * Datos del tablero del Inicio (docs/11 etapas 8 y 9, ADR-043) que comparten la API, el worker
 * y el panel.
 */

/**
 * Correos al día del plan gratuito de Brevo, 300 al día, confirmado por el usuario el 2026-12-18
 * (context/12 B94 punto 19): el saldo exacto lo da Brevo; esto es el total del día para el
 * porcentaje.
 */
export const CUPO_DIARIO_CORREOS = 300;

/** Al pasar este porcentaje del cupo del día, aviso en el panel y un correo a los admins. */
export const PCT_AVISO_CUPO_CORREOS = 80;

/** Cola del worker que lee el saldo de Brevo cada 15 minutos (hora de Colombia). */
export const COLA_CUPO_CORREOS = 'correo.cupo-brevo';

/**
 * Versiones de la casilla del seguimiento comercial (`VERSION_SEGUIMIENTO`, guardada en
 * `Client.seguimientoVersion`) que cubren el seguimiento con nombre. Solo con una de ellas se
 * guardan el cliente y la conversación en los cambios del carrito y en los clics en «Hablar con
 * un asesor», y el cliente sale con nombre en el tablero (Ley 1581, finalidad; context/12 B94
 * puntos 20 y 21).
 */
export const VERSIONES_AUTORIZACION_CON_SEGUIMIENTO: readonly string[] = [VERSION_SEGUIMIENTO];

/**
 * El usuario asumió el riesgo legal de usar con nombre los datos del tablero antes de la
 * autorización nueva (context/12 B94 punto 21). Volvió a `false` con la autorización del
 * 2026-12-17: desde ahí, solo quien aceptó la casilla del seguimiento. La migración
 * `autorizacion_seguimiento` dejó sin cliente ni conversación lo guardado antes.
 */
export const SEGUIMIENTO_RIESGO_ASUMIDO = false;

/** Tope de cambios del carrito guardados en 24 horas: un abuso no llena el disco (ADR-043). */
export const TOPE_EVENTOS_CARRITO_DIA = 20_000;

/**
 * El `ipHash` de las sesiones del set dorado, del optimizador y de «volver a medir»: no es una
 * conexión real. Lo usan la API (para no contarlas) y el worker (para no borrar la marca).
 */
export const IP_EVALUACION = 'evaluacion';

/** Días hacia atrás que relee cada vuelta: los proveedores corrigen días ya pasados. */
export const DIAS_RELECTURA_COSTOS = 35;

/**
 * Cola del worker que lee cada día los precios de referencia de los modelos de la lista pública
 * de LiteLLM (ADR-048). Solo sugieren: el gasto se mide con los precios que registra el admin.
 */
export const COLA_PRECIOS_REFERENCIA = 'ia.precios-referencia';

/**
 * Días que vale un precio de referencia: uno que la lista no trae hace más se deja de sugerir y,
 * cuando el worker vuelve a recibir la lista completa, se borra (ADR-048).
 */
export const DIAS_VIGENCIA_REFERENCIA = 7;

/**
 * Cola por la que la API le pasa al worker el resultado del monitor «Chat con la IA» (ADR-049):
 * la API revisa (solo ella descifra las claves) y el worker, que es el único en la red
 * `aviso-kuma`, se lo dice a Kuma. Así la API no gana una red.
 */
export const COLA_MONITOR_IA = 'monitoreo.ia';

/** Un resultado viejo no se manda a Kuma; sin reintentos: el siguiente llega en 5 minutos. */
export const OPCIONES_COLA_MONITOR_IA = {
  retryLimit: 0,
  expireInSeconds: 60,
  retentionSeconds: 10 * 60,
  deleteAfterSeconds: 24 * 60 * 60,
} as const;

/** Lo que la API encola: el estado y un texto fijo, sin datos. */
export interface ResultadoMonitorIa {
  estado: 'up' | 'down';
  mensaje: string;
}
