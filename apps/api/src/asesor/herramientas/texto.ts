import type { EstadoProducto } from '@interoffice/ai';
import { diaEnColombia } from '../../comun/fecha-colombia.js';

/**
 * Búsqueda por palabras del asesor (tarea 5.2, ADR-017): sin tildes, sin mayúsculas y con el
 * plural más simple quitado, para que "sillas gerentes" encuentre "Silla gerente". La BD no tiene
 * `unaccent`; el catálogo cabe en memoria (cientos de productos), así que se compara aquí.
 */

/** Palabras que no ayudan a distinguir productos. "sin" se queda: "sin brazo" es un dato. */
const VACIAS = new Set([
  'a',
  'al',
  'busco',
  'como',
  'con',
  'de',
  'del',
  'el',
  'en',
  'es',
  'la',
  'las',
  'lo',
  'los',
  'me',
  'mi',
  'mis',
  'necesito',
  'o',
  'para',
  'por',
  'que',
  'quiero',
  'se',
  'u',
  'un',
  'una',
  'unas',
  'unos',
  'y',
]);

/** Minúsculas, sin tildes y solo letras y números separados por un espacio. */
export function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Sin espacios ni signos: "BR-T" y "br t" quedan iguales ("brt"). */
export function compactar(texto: string): string {
  return normalizar(texto).replace(/ /g, '');
}

/** "sillas" → "silla"; las palabras cortas y los números quedan igual. */
export function singular(palabra: string): string {
  return palabra.length > 3 && palabra.endsWith('s') && !/\d/.test(palabra)
    ? palabra.slice(0, -1)
    : palabra;
}

/** Las palabras normalizadas y en singular, en orden y con las repetidas (para frases). */
export function tokens(texto: string): string[] {
  return normalizar(texto).split(' ').filter(Boolean).map(singular);
}

/** Las palabras normalizadas y en singular, sin repetir. */
export function palabras(texto: string): string[] {
  return [...new Set(tokens(texto))];
}

/** Palabras seguidas de la consulta que se comparan con un código compactado ("br t" → "brt"). */
const PALABRAS_POR_CODIGO = 4;

/**
 * Los tramos de 1 a 4 palabras seguidas de la consulta, compactados: un código se compara con
 * ellos y no con la consulta entera, que pegaría palabras distintas ("silla amarilla" contiene
 * "amari", y "renovar" contiene "enova").
 */
export function tramosDeConsulta(texto: string): Set<string> {
  const lista = normalizar(texto).split(' ').filter(Boolean);
  const tramos = new Set<string>();
  for (let i = 0; i < lista.length; i++) {
    for (let n = 1; n <= PALABRAS_POR_CODIGO && i + n <= lista.length; n++) {
      tramos.add(lista.slice(i, i + n).join(''));
    }
  }
  return tramos;
}

/** Las palabras de una consulta que sirven para buscar (sin vacías ni letras sueltas). */
export function terminosDeConsulta(texto: string): string[] {
  return palabras(texto).filter((p) => !VACIAS.has(p) && (p.length > 1 || /\d/.test(p)));
}

/**
 * Una palabra de la consulta está en el producto si alguna de sus palabras empieza por ella
 * ("ergo" → "ergonomica"). Con una o dos letras se exige la palabra entera.
 */
export function contieneTermino(palabrasProducto: readonly string[], termino: string): boolean {
  return termino.length < 3
    ? palabrasProducto.includes(termino)
    : palabrasProducto.some((p) => p.startsWith(termino));
}

/**
 * Una frase ("brazos fijos") está en alguna de las características si sus palabras aparecen
 * seguidas en ella, comparadas en singular. Cada característica por separado: una frase no se
 * arma con el final de una y el comienzo de otra.
 */
export function contieneFrase(caracteristicas: readonly string[], frase: string): boolean {
  const buscada = tokens(frase).join(' ');
  if (!buscada) return false;
  return caracteristicas.some((c) => ` ${tokens(c).join(' ')} `.includes(` ${buscada} `));
}

/**
 * La fecha de llegada que se le puede decir al cliente: solo si está PROXIMAMENTE y la fecha
 * es hoy o después, en la hora de Colombia (context/12 B18 y B19). Si no, `null`: el asesor dice
 * que comercial confirma.
 */
export function fechaVisible(
  estado: EstadoProducto,
  fecha: Date | null,
  ahora: Date,
): string | null {
  if (estado !== 'PROXIMAMENTE' || !fecha) return null;
  const dia = fecha.toISOString().slice(0, 10);
  return dia >= diaEnColombia(ahora) ? dia : null;
}
