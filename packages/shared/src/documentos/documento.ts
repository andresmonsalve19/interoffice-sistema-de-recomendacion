/**
 * Número de documento (NIT, CC o CE) tal como se guarda y se busca: solo dígitos, sin separadores
 * y sin ceros a la izquierda. La misma regla la usan la importación de clientes y el ingreso del
 * cliente, para que "0010203040" y 10203040 sean el mismo documento (context/12 B15).
 */

/** Máximo de dígitos (CHECK `documento ~ '^[0-9]{1,15}$'` de la BD). */
export const DIGITOS_MAXIMOS_DOCUMENTO = 15;

/**
 * Solo dígitos, o grupos de miles separados por punto, espacio o espacio duro (no saltos de línea
 * ni tabulaciones), siempre el mismo separador
 * ("10.203.040", "10 203 040"). La coma no se acepta: en Colombia es el separador decimal, y
 * "10.203.040,00" o "10203040,5" no deben convertirse en otro número.
 */
const CON_MILES = /^\d{1,3}([. \u00a0])\d{3}(?:\1\d{3})*$/;

/**
 * Quita los separadores de miles y los ceros a la izquierda. Devuelve null si el texto no es un
 * número entero de 1 a 15 dígitos distinto de cero (p. ej. trae letras, guion, coma o es solo
 * ceros).
 */
export function normalizarDocumento(texto: string): string | null {
  const limpio = texto.trim();
  if (!/^\d+$/.test(limpio) && !CON_MILES.test(limpio)) return null;
  const digitos = limpio.replace(/\D/g, '').replace(/^0+/, '');
  return /^[1-9]\d{0,14}$/.test(digitos) ? digitos : null;
}
