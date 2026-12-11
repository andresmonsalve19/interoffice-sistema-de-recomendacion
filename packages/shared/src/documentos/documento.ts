/**
 * Número de documento (NIT, CC o CE) tal como se guarda y se busca: solo dígitos, sin separadores
 * y sin ceros a la izquierda. La misma regla la usan la importación de clientes y el ingreso del
 * cliente, para que "0010203040" y 10203040 sean el mismo documento (context/12 B15).
 */

/** Máximo de dígitos (CHECK `documento ~ '^[0-9]{1,15}$'` de la BD). */
export const DIGITOS_MAXIMOS_DOCUMENTO = 15;

/**
 * Quita puntos, espacios, comas y ceros a la izquierda. Devuelve null si lo que queda no es un
 * número de 1 a 15 dígitos distinto de cero (p. ej. trae letras, guion o es solo ceros).
 */
export function normalizarDocumento(texto: string): string | null {
  const digitos = texto.replace(/[.\s,]/g, '').replace(/^0+/, '');
  return /^[1-9]\d{0,14}$/.test(digitos) ? digitos : null;
}
