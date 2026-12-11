/** Conversión entre las letras de una columna de Excel y su número (A = 1). */

/** Columna más alta de Excel (XFD). */
export const COLUMNA_MAXIMA = 16_384;

/** "A" → 1, "xfd" → 16 384. Quien llama ya comprobó que son de 1 a 3 letras de la A a la Z. */
export function numeroDeColumna(letras: string): number {
  let numero = 0;
  for (const letra of letras.toUpperCase()) numero = numero * 26 + (letra.charCodeAt(0) - 64);
  return numero;
}

/** 1 → "A", 16 384 → "XFD". */
export function letrasDeColumna(numero: number): string {
  if (!Number.isInteger(numero) || numero < 1) {
    throw new RangeError(`Número de columna inválido: ${numero}`);
  }
  let letras = '';
  for (let n = numero; n > 0; n = Math.floor((n - 1) / 26)) {
    letras = String.fromCharCode(65 + ((n - 1) % 26)) + letras;
  }
  return letras;
}
