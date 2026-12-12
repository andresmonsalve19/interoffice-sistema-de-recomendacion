/**
 * Contrato entre la API, que encola, y el worker de importaciones, que analiza y aplica
 * (ADR-009). Los datos del job van por la cola; el archivo, por el volumen compartido.
 */

/** Lee el archivo, lo cruza con la BD y guarda la vista previa. Datos: `TrabajoAnalisis`. */
export const COLA_ANALIZAR = 'importacion.analizar';
/** Aplica lo que mostró la vista previa. Datos: `TrabajoAplicacion`. */
export const COLA_APLICAR = 'importacion.aplicar';
/** Vence las vistas previas viejas y los jobs atascados (programada cada hora). */
export const COLA_LIMPIAR = 'importacion.limpiar';

export interface TrabajoAnalisis {
  importacionId: string;
}

/**
 * Solo el id: quién aplica (puede no ser quien subió) lo toma el worker de la auditoría
 * `importacion.aprobada` que la API escribe en la misma transacción que la aprobación, no de la
 * cola.
 */
export interface TrabajoAplicacion {
  importacionId: string;
}

/** Nombre del archivo en el almacenamiento: un UUID y la extensión, nunca el nombre original. */
export const NOMBRE_ARCHIVO_IMPORTACION =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.xlsx$/;

/** Qué pasa con cada fila o registro en la vista previa. */
export type AccionImportacion = 'nuevo' | 'modificado' | 'sin_cambios' | 'quitado';

/** Conteos de la vista previa y del resultado. */
export interface ResumenImportacion {
  filas: number;
  nuevos: number;
  modificados: number;
  sinCambios: number;
  /** Clientes desactivados o precios quitados por un reemplazo. */
  quitados: number;
  /**
   * Clientes existentes a los que les cambia el correo (el del OTP de la lista 2): solo en una
   * importación de clientes, para que el admin lo vea antes de aplicar.
   */
  correosCambiados?: number;
}

/** Un problema del archivo: la fila (o nulo si es del archivo entero) y qué revisar. */
export interface ProblemaImportacion {
  fila: number | null;
  mensaje: string;
}

/**
 * Un cambio de la vista previa. Sin datos personales en claro: de un cliente, solo el documento
 * y el correo enmascarados, y los nombres de los campos que cambian (no sus valores).
 */
export interface CambioImportacion {
  /** Fila del Excel, o nulo si el registro no viene en el archivo (reemplazo). */
  fila: number | null;
  accion: Exclude<AccionImportacion, 'sin_cambios'>;
  /** Id del registro que cambia (nulo si es nuevo). */
  id: string | null;
  /** Qué es, para mostrarlo: la referencia del producto, el paquete o el documento enmascarado. */
  etiqueta: string;
  /** Campos que cambian; con sus valores antes y después si no son datos personales. */
  campos: Record<string, { antes: unknown; despues: unknown } | null>;
}

export interface VistaPreviaImportacion {
  resumen: ResumenImportacion;
  /** Hasta `MAX_CAMBIOS_VISTA_PREVIA`; `cambiosOmitidos` cuenta el resto. */
  cambios: CambioImportacion[];
  cambiosOmitidos: number;
  avisos: ProblemaImportacion[];
  /** SHA-256 del plan: al aplicar se recalcula y debe coincidir (ADR-009 §3). */
  huella: string;
  /** Hoja y título leídos de una lista, para confirmar que es la que se eligió (A21). */
  hoja?: string;
  titulo?: string;
}

export const MAX_CAMBIOS_VISTA_PREVIA = 5_000;

/** Tamaño máximo del Excel subido (docs/03 §9). */
export const TOPE_ARCHIVO_IMPORTACION = 10 * 1024 * 1024;

/**
 * Opciones de las colas de importación en pg-boss. Las crea quien llegue primero (la API al
 * encolar o el worker al arrancar), así que las dos partes usan las mismas. Sin reintentos: un
 * error de formato no se arregla repitiendo. El vencimiento cubre lo más que tarda un job en el
 * worker, contando la espera en su fila (unos 17 minutos; el worker lo comprueba al arrancar).
 */
export const OPCIONES_COLA_IMPORTACION = {
  retryLimit: 0,
  expireInSeconds: 20 * 60,
  retentionSeconds: 24 * 60 * 60,
  deleteAfterSeconds: 7 * 24 * 60 * 60,
} as const;

/** Una vista previa sin aplicar vence a las 24 horas (context/12 B30): se cancela y se borra. */
export const VIGENCIA_VISTA_PREVIA_MS = 24 * 60 * 60_000;

/** Importaciones sin terminar que puede tener cada admin, y toda la API (context/12 B30). */
export const MAX_IMPORTACIONES_POR_ADMIN = 3;
export const MAX_IMPORTACIONES_EN_CURSO = 20;
/**
 * Subidas por admin en una hora, terminadas o no (context/12 B30): cada una cuesta hasta un
 * minuto de CPU y 512 MB en el worker, y una con errores ya no cuenta como "sin terminar".
 */
export const MAX_SUBIDAS_POR_HORA = 20;
