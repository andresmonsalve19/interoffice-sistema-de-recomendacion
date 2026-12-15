import { createOpenAI } from '@ai-sdk/openai';
import { embedMany } from 'ai';
import { sinRedirecciones } from './proveedores.js';

/**
 * Embeddings para la búsqueda semántica del catálogo (tarea 2.6, ADR-005). El modelo lo eligió el
 * usuario: OpenAI `text-embedding-3-small`, de 1536 dimensiones. Esas dimensiones las fija la
 * columna `vector(1536)` de la BD: cambiar de modelo exige una migración y recalcularlos todos.
 */
export const MODELO_EMBEDDINGS = {
  proveedor: 'openai',
  id: 'text-embedding-3-small',
  dimensiones: 1536,
} as const;

/** Nombre que se guarda con cada embedding: "openai:text-embedding-3-small". */
export const NOMBRE_MODELO_EMBEDDINGS = `${MODELO_EMBEDDINGS.proveedor}:${MODELO_EMBEDDINGS.id}`;

export const URL_OPENAI = 'https://api.openai.com/v1';

/** Tope por texto: los del catálogo tienen unos cientos de caracteres (el modelo admite ~8k tokens). */
export const LARGO_MAXIMO_TEXTO_EMBEDDING = 8_000;

export interface GeneradorDeEmbeddings {
  /** Proveedor y modelo, como se guarda en la BD. */
  readonly modelo: string;
  readonly dimensiones: number;
  /** Un vector por texto, en el mismo orden. */
  generar(textos: readonly string[]): Promise<number[][]>;
}

export interface OpcionesOpenAI {
  /** Clave de la API. Llega del entorno del worker; nunca se registra ni se devuelve. */
  clave: string;
  /** Tiempo máximo de cada llamada (por defecto, 30 s). */
  tiempoMaximoMs?: number;
  /**
   * Reintentos ante un fallo pasajero (por defecto, 2). Una búsqueda del cliente usa 0: si
   * falla, se busca por palabras, sin volver a enviar el texto (docs/03 §24).
   */
  maxReintentos?: number;
  /**
   * Recibe los tokens que cobró cada llamada que respondió (tarea 5.5): la API los registra en
   * `UsageEvent`. No se llama si OpenAI falla.
   */
  alMedir?: (tokens: number) => void;
  /** Solo para pruebas: reemplaza la llamada HTTP. */
  fetch?: typeof globalThis.fetch;
}

/**
 * Error sin detalles de la llamada: los errores del SDK traen el cuerpo enviado (los textos) y las
 * cabeceras de la respuesta, que no deben terminar en un log. Solo el código HTTP, si lo hay.
 */
export class ErrorDeEmbeddings extends Error {
  override readonly name = 'ErrorDeEmbeddings';
  constructor(
    mensaje: string,
    readonly estadoHttp?: number,
  ) {
    super(mensaje);
  }
}

export function crearGeneradorOpenAI(opciones: OpcionesOpenAI): GeneradorDeEmbeddings {
  if (!opciones.clave.trim()) throw new ErrorDeEmbeddings('Falta la clave de OpenAI.');
  const proveedor = createOpenAI({
    apiKey: opciones.clave,
    // Fija: si no, el SDK toma OPENAI_BASE_URL del entorno y la clave podría ir a otro host.
    baseURL: URL_OPENAI,
    fetch: sinRedirecciones(opciones.fetch),
  });
  const modelo = proveedor.embedding(MODELO_EMBEDDINGS.id);
  const tiempoMaximoMs = opciones.tiempoMaximoMs ?? 30_000;

  return {
    modelo: NOMBRE_MODELO_EMBEDDINGS,
    dimensiones: MODELO_EMBEDDINGS.dimensiones,
    async generar(textos) {
      if (textos.length === 0) return [];
      for (const texto of textos) {
        if (!texto.trim()) throw new ErrorDeEmbeddings('Hay un texto vacío para el embedding.');
        if (texto.length > LARGO_MAXIMO_TEXTO_EMBEDDING) {
          throw new ErrorDeEmbeddings('Hay un texto muy largo para el embedding.');
        }
      }
      let embeddings: number[][];
      let tokens: number;
      try {
        ({
          embeddings,
          usage: { tokens },
        } = await embedMany({
          model: modelo,
          values: [...textos],
          maxRetries: opciones.maxReintentos ?? 2,
          maxParallelCalls: 2,
          abortSignal: AbortSignal.timeout(tiempoMaximoMs),
          // Una integración global de telemetría (fase 5) no debe recibir el catálogo ni las
          // búsquedas de los clientes.
          telemetry: { isEnabled: false },
        }));
      } catch (error) {
        throw new ErrorDeEmbeddings('OpenAI no devolvió los embeddings.', estadoHttpDe(error));
      }
      opciones.alMedir?.(Number.isFinite(tokens) && tokens > 0 ? tokens : 0);
      if (embeddings.length !== textos.length) {
        throw new ErrorDeEmbeddings('OpenAI devolvió otra cantidad de embeddings.');
      }
      for (const vector of embeddings) revisarVector(vector, MODELO_EMBEDDINGS.dimensiones);
      return embeddings;
    },
  };
}

/** Las dimensiones esperadas y solo números finitos (pgvector rechaza NaN e infinitos). */
export function revisarVector(vector: readonly number[], dimensiones: number): void {
  if (vector.length !== dimensiones) {
    throw new ErrorDeEmbeddings(
      `El embedding tiene ${vector.length} dimensiones y se esperaban ${dimensiones}.`,
    );
  }
  if (!vector.every((x) => typeof x === 'number' && Number.isFinite(x))) {
    throw new ErrorDeEmbeddings('El embedding tiene valores que no son números finitos.');
  }
}

function estadoHttpDe(error: unknown): number | undefined {
  // APICallError del SDK (también dentro de RetryError.lastError).
  for (let e: unknown = error, i = 0; e && typeof e === 'object' && i < 3; i++) {
    const estado = (e as { statusCode?: unknown }).statusCode;
    if (typeof estado === 'number') return estado;
    e = (e as { lastError?: unknown }).lastError;
  }
  return undefined;
}
