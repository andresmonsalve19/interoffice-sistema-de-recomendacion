import type { GeneradorDeEmbeddings } from '@interoffice/ai';
import {
  buscarProductosCercanos,
  DIMENSIONES_EMBEDDING,
  LIMITE_MAXIMO_BUSQUEDA,
  embeddingsPendientes,
  guardarEmbedding,
  type ConsultasEmbeddings,
  type ProductoCercano,
} from '@interoffice/db';

/**
 * Une la BD con el proveedor de embeddings (tarea 2.6, ADR-005). Lo usa el comando
 * `embeddings` y, desde la fase 4, el trabajo que corre después de cada importación.
 */

/** Textos por llamada al proveedor (OpenAI admite hasta 2048). */
export const TAMANO_LOTE = 100;

/** Tope de la consulta de búsqueda: una necesidad del cliente, no un documento. */
export const LARGO_MAXIMO_CONSULTA = 1_000;

export interface ResultadoActualizacion {
  /** Embeddings nuevos o recalculados. */
  actualizados: number;
}

/**
 * Calcula los embeddings que faltan o cambiaron (otro texto u otro modelo) y los guarda. Lo que
 * ya está al día no se vuelve a pedir, así que repetirlo no cuesta nada.
 */
export async function actualizarEmbeddings(
  prisma: ConsultasEmbeddings,
  generador: GeneradorDeEmbeddings,
  opciones: { tamanoLote?: number } = {},
): Promise<ResultadoActualizacion> {
  revisarDimensiones(generador);
  const tamanoLote = opciones.tamanoLote ?? TAMANO_LOTE;
  const pendientes = await embeddingsPendientes(prisma, generador.modelo);
  let actualizados = 0;
  for (let i = 0; i < pendientes.length; i += tamanoLote) {
    const lote = pendientes.slice(i, i + tamanoLote);
    const vectores = await generador.generar(lote.map((p) => p.texto));
    for (const [j, pendiente] of lote.entries()) {
      const vector = vectores[j];
      if (!vector) throw new Error('El proveedor devolvió menos embeddings que textos.');
      await guardarEmbedding(prisma, {
        productId: pendiente.productId,
        modelo: generador.modelo,
        hash: pendiente.hash,
        vector,
      });
      actualizados++;
    }
  }
  return { actualizados };
}

/** Los productos activos más parecidos a un texto libre ("silla para cajero…"). Sin precio. */
export async function buscarPorTexto(
  prisma: ConsultasEmbeddings,
  generador: GeneradorDeEmbeddings,
  texto: string,
  limite = 10,
): Promise<ProductoCercano[]> {
  revisarDimensiones(generador);
  const consulta = texto.replace(/\s+/g, ' ').trim();
  if (!consulta) throw new RangeError('La búsqueda está vacía.');
  if (consulta.length > LARGO_MAXIMO_CONSULTA) {
    throw new RangeError(`La búsqueda es muy larga (máximo ${LARGO_MAXIMO_CONSULTA} caracteres).`);
  }
  // Antes de pagar la llamada al proveedor.
  if (!Number.isInteger(limite) || limite < 1 || limite > LIMITE_MAXIMO_BUSQUEDA) {
    throw new RangeError(`El límite debe ser un entero entre 1 y ${LIMITE_MAXIMO_BUSQUEDA}.`);
  }
  const [vector] = await generador.generar([consulta]);
  if (!vector) throw new Error('El proveedor no devolvió el embedding de la búsqueda.');
  return buscarProductosCercanos(prisma, vector, { modelo: generador.modelo, limite });
}

function revisarDimensiones(generador: GeneradorDeEmbeddings): void {
  if (generador.dimensiones !== DIMENSIONES_EMBEDDING) {
    throw new RangeError(
      `El modelo ${generador.modelo} da ${generador.dimensiones} dimensiones y la BD guarda ` +
        `${DIMENSIONES_EMBEDDING}: hace falta una migración (ADR-005).`,
    );
  }
}
