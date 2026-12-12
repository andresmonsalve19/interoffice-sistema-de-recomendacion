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
  /** Quien llamó canceló la llamada (o se acabó su tiempo). */
  | 'CANCELADA';

/** Por qué falló un intento, sin datos de la conversación. */
export interface IntentoFallido {
  proveedor: ProveedorIA;
  modelo: string;
  /** `sin_clave`: no hay clave activa o no se puede descifrar. */
  motivo: 'sin_clave' | 'http' | 'red' | 'otro';
  estadoHttp?: number;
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
  motivo: 'http' | 'red' | 'otro';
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

/** Clasifica un error del SDK o de la red sin quedarse con su contenido. */
export function describirFallo(error: unknown): DescripcionDeFallo {
  if (APICallError.isInstance(error)) {
    const espera = leerReintentarTras(error.responseHeaders);
    return {
      motivo: error.statusCode === undefined ? 'red' : 'http',
      ...(error.statusCode === undefined ? {} : { estadoHttp: error.statusCode }),
      reintentable: error.isRetryable,
      ...(espera === undefined ? {} : { esperaPedidaMs: espera }),
    };
  }
  if (esErrorDeRed(error)) return { motivo: 'red', reintentable: true };
  return { motivo: 'otro', reintentable: false };
}
