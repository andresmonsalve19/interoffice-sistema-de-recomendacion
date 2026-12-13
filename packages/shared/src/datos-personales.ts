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

export const MARCA_CORREO = '[correo]';
export const MARCA_NUMERO = '[número]';

/**
 * Los números largos del texto que podrían ser un código de producto (sin el signo +), para
 * consultar cuáles existen antes de {@link ocultarDatosPersonales}.
 */
export function numerosLargos(texto: string): string[] {
  return [
    ...new Set([...texto.replace(CORREO, ' ').matchAll(NUMERO_LARGO)].map((m) => m[0])),
  ].filter((numero) => !numero.startsWith('+'));
}

/**
 * Como {@link quitarDatosPersonales}, pero para un mensaje que el modelo debe seguir leyendo
 * (tarea 5.4): cambia cada dato por una marca en lugar de borrarlo y no toca los espacios ni los
 * saltos de línea. Los números de `conservar` (los códigos de producto que existen) quedan igual.
 */
export function ocultarDatosPersonales(
  texto: string,
  conservar: ReadonlySet<string> = new Set(),
): string {
  return texto
    .replace(CORREO, MARCA_CORREO)
    .replace(NUMERO_LARGO, (numero) => (conservar.has(numero) ? numero : MARCA_NUMERO));
}
