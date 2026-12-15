import { createHash } from 'node:crypto';
import type { GeneradorDeEmbeddings } from '@interoffice/ai';
import { DIMENSIONES_EMBEDDING } from '@interoffice/db';

/**
 * Generador determinista para pruebas, sin red ni clave: cada palabra suma 1 en una dimensión
 * elegida por su hash, y el vector se normaliza. Textos con las mismas palabras quedan cerca.
 * No sirve para medir la calidad de la búsqueda (eso necesita el modelo real).
 */
export function crearGeneradorFalso(modelo = 'prueba:palabras'): GeneradorDeEmbeddings & {
  llamadas: string[][];
} {
  const llamadas: string[][] = [];
  return {
    modelo,
    dimensiones: DIMENSIONES_EMBEDDING,
    llamadas,
    generar(textos) {
      llamadas.push([...textos]);
      return Promise.resolve(textos.map(vectorDePalabras));
    },
  };
}

export function vectorDePalabras(texto: string): number[] {
  const vector = new Array<number>(DIMENSIONES_EMBEDDING).fill(0);
  for (const palabra of texto.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    const indice = createHash('sha256').update(palabra).digest().readUInt32BE(0);
    vector[indice % DIMENSIONES_EMBEDDING]! += 1;
  }
  const norma = Math.hypot(...vector) || 1;
  return vector.map((x) => x / norma);
}
