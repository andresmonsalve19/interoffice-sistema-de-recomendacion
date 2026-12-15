/**
 * Quita de un texto libre los datos personales que se reconocen por su forma, antes de enviarlo
 * a un proveedor externo (docs/03 §4 y §24, Ley 1581): correos, números largos (cédula, NIT,
 * celular, cuenta) y el prefijo +57. No es un filtro completo (un nombre o una dirección pasan):
 * es la primera capa; el guardián de la 5.4 agrega las demás.
 */

import { quitarInvisibles } from './texto.js';

/**
 * Un correo, también con espacios alrededor de la arroba ("ana @ ejemplo.co"). Con topes en cada
 * parte y sin empezar a mitad de palabra: sin ellos, un texto largo sin espacios toma tiempo
 * cuadrático.
 */
const CORREO =
  /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]{1,64}[^\S\r\n]?@[^\S\r\n]?[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){0,6}\.\p{L}{2,24}(?![\p{L}\p{N}])/gu;

/** +57 suelto o pegado al número. */
const PREFIJO_PAIS = /\+\s?57\b/g;

/**
 * 7 o más dígitos, con o sin un separador entre ellos (espacio, punto, coma, guion o barra, que
 * puede llevar un espacio a cada lado): "1.234.567.890", "900123456-7", "300 - 123 - 4567",
 * "1,234,567". Un código de producto con letras ("EJ-260", "BR002PP") no se toca; uno solo de
 * dígitos y guiones también sale, y para eso queda la búsqueda por palabras, que no sale del
 * servidor. Tampoco se distingue "EJ-1234567": antes se oculta un dato que se deja pasar.
 */
const NUMERO_LARGO = /\+?\d(?:(?:[^\S\r\n]?[.,\-/][^\S\r\n]?|[^\S\r\n])?\d){6,}/g;

/**
 * El texto en NFKC y sin caracteres invisibles: dígitos de ancho completo o un espacio de ancho
 * cero no esconden un número ni un correo.
 */
function plano(texto: string): string {
  return quitarInvisibles(texto.normalize('NFKC'));
}

export function quitarDatosPersonales(texto: string): string {
  return plano(texto)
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
 * consultar cuáles existen antes de {@link ocultarDatosPersonales}. De un número con espacios
 * van también sus partes: en "el 1234567 10 unidades" el código es "1234567".
 */
export function numerosLargos(texto: string): string[] {
  const numeros = [...plano(texto).replace(CORREO, ' ').matchAll(NUMERO_LARGO)]
    .map((m) => m[0])
    .filter((numero) => !numero.startsWith('+'));
  return [...new Set(numeros.flatMap((n) => [n, ...partes(n)]))];
}

/** Las partes de un número separadas por espacios, si las tiene. */
function partes(numero: string): string[] {
  const lista = numero.split(/\s+/).filter((p) => /\d/.test(p));
  return lista.length > 1 ? lista : [];
}

/**
 * Como {@link quitarDatosPersonales}, pero para un mensaje que el modelo debe seguir leyendo
 * (tarea 5.4): cambia cada dato por una marca en lugar de borrarlo y no toca los espacios ni los
 * saltos de línea. Los números de `conservar` (los códigos de producto que existen) quedan igual;
 * si el número es un código seguido de otra cifra ("1234567 10"), queda el código y la cifra
 * corta, y se oculta lo que siga siendo largo.
 */
export function ocultarDatosPersonales(
  texto: string,
  conservar: ReadonlySet<string> = new Set(),
): string {
  return plano(texto)
    .replace(CORREO, MARCA_CORREO)
    .replace(NUMERO_LARGO, (numero) => {
      if (conservar.has(numero)) return numero;
      if (!partes(numero).some((p) => conservar.has(p))) return MARCA_NUMERO;
      return numero
        .split(/(\s+)/)
        .map((p) =>
          /^\s*$/.test(p) || conservar.has(p) || p.replace(/\D/g, '').length < 7 ? p : MARCA_NUMERO,
        )
        .join('');
    });
}
