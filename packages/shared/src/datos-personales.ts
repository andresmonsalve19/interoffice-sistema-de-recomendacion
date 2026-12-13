/**
 * Quita de un texto libre los datos personales que se reconocen por su forma, antes de enviarlo
 * a un proveedor externo (docs/03 §4 y §24, Ley 1581): correos, números largos (cédula, NIT,
 * celular, cuenta) y el prefijo +57. No es un filtro completo (un nombre o una dirección pasan):
 * es la primera capa; el guardián de la 5.4 agrega las demás.
 */

const CORREO = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu;

/** +57 suelto o pegado al número. */
const PREFIJO_PAIS = /\+\s?57\b/g;

/**
 * 7 o más dígitos, con o sin separadores sueltos entre ellos (espacio, punto, guion o barra):
 * "1.234.567.890", "900123456-7", "300 123 4567". Un código de producto con letras ("EJ-260",
 * "BR002PP") no se toca; uno solo de dígitos y guiones también sale, y para eso queda la búsqueda
 * por palabras, que no sale del servidor.
 */
const NUMERO_LARGO = /\+?\d(?:[ .\-/]?\d){6,}/g;

export function quitarDatosPersonales(texto: string): string {
  return texto
    .replace(CORREO, ' ')
    .replace(PREFIJO_PAIS, ' ')
    .replace(NUMERO_LARGO, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
