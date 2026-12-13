import { APICallError } from '@ai-sdk/provider';
import type { ProveedorIA } from '../proveedores.js';

export type CodigoErrorIA =
  /** El agente no tiene modelo configurado en el panel. */
  | 'SIN_CONFIGURACION'
  /** El agente no tiene un prompt activo. */
  | 'SIN_PROMPT'
  /** Ningún modelo del agente tiene clave utilizable. */
  | 'SIN_CLAVE'
  /** Fallaron el modelo principal y el de respaldo (después de reintentar). */
  | 'PROVEEDOR'
  /** Ningún modelo empezó a responder a tiempo, o se acabó el tiempo de toda la llamada. */
  | 'TIEMPO'
  /** Quien llamó canceló la llamada. */
  | 'CANCELADA'
  /** Se llegó al tope de gasto del mes y la IA quedó detenida (tarea 5.5, ADR-020). */
  | 'PRESUPUESTO';

/**
 * Por qué falló un intento:
 * - `sin_clave`: el proveedor no tiene clave activa.
 * - `clave_ilegible`: la clave no se pudo leer o descifrar (BD caída, texto cifrado alterado).
 * - `modelo_invalido`: el nombre guardado no pasa `esModeloValido` (no se llama al proveedor).
 * - `http`, `red`: el proveedor contestó con un error o no se pudo hablar con él.
 * - `tiempo`: el modelo no empezó a responder dentro del plazo del intento.
 * - `otro`: cualquier otra cosa (p. ej., un error del flujo de respuesta).
 */
export type MotivoDeFallo =
  'sin_clave' | 'clave_ilegible' | 'modelo_invalido' | 'http' | 'red' | 'tiempo' | 'otro';

/** Por qué falló un intento, sin datos de la conversación. */
export interface IntentoFallido {
  proveedor: ProveedorIA;
  modelo: string;
  motivo: MotivoDeFallo;
  estadoHttp?: number;
  /** El nombre de la clase del error (p. ej., `OperationError`), nunca su mensaje. */
  causa?: string;
  /** Cuántas veces se llamó a ese modelo. */
  llamadas: number;
}

/**
 * El único error que sale del gateway. Los errores del SDK traen el cuerpo enviado (la
 * conversación del cliente), las cabeceras y la respuesta del proveedor: nada de eso se copia
 * aquí, ni como `cause`, para que no termine en un log (docs/03 §2).
 */
export class ErrorDeIA extends Error {
  override readonly name = 'ErrorDeIA';
  constructor(
    readonly codigo: CodigoErrorIA,
    mensaje: string,
    readonly intentos: readonly IntentoFallido[] = [],
  ) {
    super(mensaje);
  }

  static esInstancia(error: unknown): error is ErrorDeIA {
    return error instanceof ErrorDeIA;
  }
}

export interface DescripcionDeFallo {
  motivo: 'http' | 'red' | 'tiempo' | 'otro';
  estadoHttp?: number;
  /** Si vale la pena repetir la llamada al mismo modelo (429, 5xx, red). */
  reintentable: boolean;
  /** Espera que pidió el proveedor (`retry-after`), en milisegundos. */
  esperaPedidaMs?: number;
}

/** Errores de red de `fetch` en Node (undici): sin respuesta HTTP. */
function esErrorDeRed(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'TypeError' && /fetch failed|network/i.test(error.message)) return true;
  const codigo = (error as { code?: unknown }).code;
  return (
    typeof codigo === 'string' &&
    /^(ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|UND_ERR_[A-Z_]+)$/.test(codigo)
  );
}

function leerReintentarTras(cabeceras: Record<string, string> | undefined): number | undefined {
  const valor = cabeceras?.['retry-after-ms'] ?? cabeceras?.['retry-after'];
  if (valor === undefined) return undefined;
  if (cabeceras?.['retry-after-ms'] !== undefined) {
    const ms = Number(valor);
    return Number.isFinite(ms) && ms >= 0 ? ms : undefined;
  }
  const segundos = Number(valor);
  if (Number.isFinite(segundos) && segundos >= 0) return segundos * 1000;
  const fecha = Date.parse(valor);
  return Number.isNaN(fecha) ? undefined : Math.max(0, fecha - Date.now());
}

/**
 * Un 429 de OpenAI por saldo agotado (`insufficient_quota`): repetirlo no sirve, así que se
 * pasa de una vez al respaldo. Solo se busca el código; el cuerpo no se guarda.
 */
function esSinSaldo(error: APICallError): boolean {
  return error.statusCode === 429 && /insufficient_quota/.test(error.responseBody ?? '');
}

/**
 * Una parte `error` del flujo con un error pasajero del proveedor, p. ej. el
 * `overloaded_error` de Anthropic, que llega con estado 200 después de abrir el flujo.
 */
function esSobrecargaEnFlujo(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const tipo = (error as { type?: unknown }).type;
  return typeof tipo === 'string' && /^(overloaded_error|rate_limit_error|api_error)$/.test(tipo);
}

/** Clasifica un error del SDK o de la red sin quedarse con su contenido. */
export function describirFallo(error: unknown): DescripcionDeFallo {
  if (APICallError.isInstance(error)) {
    const espera = leerReintentarTras(error.responseHeaders);
    return {
      motivo: error.statusCode === undefined ? 'red' : 'http',
      ...(error.statusCode === undefined ? {} : { estadoHttp: error.statusCode }),
      reintentable: error.isRetryable && !esSinSaldo(error),
      ...(espera === undefined ? {} : { esperaPedidaMs: espera }),
    };
  }
  if (esErrorDeRed(error)) return { motivo: 'red', reintentable: true };
  if (esSobrecargaEnFlujo(error)) return { motivo: 'otro', reintentable: true };
  return { motivo: 'otro', reintentable: false };
}
