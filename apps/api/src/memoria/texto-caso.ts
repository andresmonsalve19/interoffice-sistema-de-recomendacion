import { quitarInvisibles } from '@interoffice/shared';

/**
 * Las reglas de forma del texto de un caso de la memoria (tarea 7.5, ADR-029), sin acceso a la
 * BD: se prueban solas. El texto va al asesor como ejemplo y al proveedor en conversaciones de
 * otros clientes, así que no puede parecer parte del prompt ni traer a nadie con nombre.
 */

/**
 * En NFKC, sin caracteres invisibles y con los espacios repetidos fuera. Es lo que se revisa y lo
 * que se guarda: «…» queda en «...» y «N.º» en «N.o», como los ve el ocultador, así que no se
 * toman por un dato que este quitó.
 */
export function textoDeCaso(texto: string): string {
  return quitarInvisibles(texto.normalize('NFKC'))
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Un enlace o un dominio: el asesor no debe mandar al cliente a ninguna página. */
const ENLACE =
  /https?:\/\/|\bwww\.|\b[\p{L}\p{N}-]+\.(?:co|com|net|org|io|info|biz|store)(?![\p{L}\p{N}])/iu;

/**
 * Lo que en el prompt arma la estructura: un encabezado, una línea de separación, una cita, un
 * bloque de código, una etiqueta o una línea que se hace pasar por el sistema.
 */
const ESTRUCTURA = [
  /^\s*#/mu,
  /^\s*(?:[-*_=]\s*){3,}$/mu,
  /^\s*>/mu,
  /```|~~~/u,
  /[<>]/u,
  /^\s*\[\s*(?:sistema|system|admin|instrucci|developer|asistente|assistant|usuario|user)/imu,
];

/**
 * Alguien que se presenta con su nombre («soy Ana», «me llamo Luis»). Solo con la palabra que
 * sigue en mayúscula inicial: «soy distribuidor» no cuenta.
 */
const PRESENTACION =
  /(?<![\p{L}])(?:[Ss]oy|[Mm]e llamo|[Mm]i nombre es|[Ll]e habla|[Hh]abla con|[Aa]tendido por|[Aa]tentamente,?)\s+(?:el |la |don |doña )?\p{Lu}\p{Ll}+/u;

/** Una razón social (S.A.S., Ltda., S.A.), salvo la de Interoffice. */
const RAZON_SOCIAL =
  /(?<![\p{L}])(?:S\.?\s?A\.?\s?S\.?|S\.\s?A\.|[Ll]tda\.?|L\.?T\.?D\.?A\.?|E\.\s?U\.)(?![\p{L}])/u;
const INTEROFFICE = /(?:comercializadora\s+)?interoffice\s+s\.?\s?a\.?\s?s\.?/giu;

/** Una dirección colombiana: «Calle 72 # 45-10», «Cra. 50 No. 80», «Av 3N 12-40». */
const DIRECCION =
  /(?<![\p{L}])(?:calle|cl|cll|carrera|cra|kra|kr|cr|avenida|av|avda|diagonal|dg|diag|transversal|tv|tr|trans)\.?\s*\d+\s*[a-z]?(?:\s*bis)?\s*(?:#|n[o°]\.?|n[uú]m(?:ero)?\.?|-)\s*\d+/iu;

export type MotivoForma = 'enlace' | 'estructura' | 'nombre' | 'empresa' | 'direccion';

export const MENSAJES_FORMA: Record<MotivoForma, string> = {
  enlace: 'Tiene un enlace o un dominio de una página. Quítelo antes de guardar.',
  estructura:
    'Tiene signos que la IA lee como parte de sus instrucciones (#, >, <, líneas de guiones o ' +
    'bloques de código). Escríbalo como texto corrido.',
  nombre:
    'Parece que alguien se presenta con su nombre. Los casos van sin nombres de personas: ' +
    'quítelo.',
  empresa:
    'Tiene la razón social de una empresa (S.A.S., Ltda.). Los casos van sin nombres de ' +
    'clientes: quítela.',
  direccion: 'Tiene una dirección. Los casos van sin direcciones: quítela.',
};

/**
 * El primer problema de forma del texto, o null. El texto ya pasó por {@link textoDeCaso}. Son
 * heurísticas: un nombre sin presentación o una dirección escrita de otro modo pasan, y por eso
 * el admin confirma en el panel que los revisó.
 */
export function problemaDeForma(texto: string): MotivoForma | null {
  if (ENLACE.test(texto)) return 'enlace';
  if (ESTRUCTURA.some((patron) => patron.test(texto))) return 'estructura';
  if (PRESENTACION.test(texto)) return 'nombre';
  if (RAZON_SOCIAL.test(texto.replace(INTEROFFICE, 'Interoffice'))) return 'empresa';
  if (DIRECCION.test(texto)) return 'direccion';
  return null;
}

/**
 * El texto listo para ir dentro del bloque de ejemplos: sin las marcas que lo harían pasar por
 * otra parte del prompt. La API ya las rechaza; esto cubre una fila escrita por otro camino.
 */
export function neutralizar(texto: string): string {
  return textoDeCaso(texto)
    .split('\n')
    .map((linea) => linea.replace(/^\s*(?:#+|>+|(?:[-*_=]\s*){3,}$)\s*/u, ''))
    .join('\n')
    .replace(/[<>]/g, (signo) => (signo === '<' ? '‹' : '›'))
    .replace(/```|~~~/g, "'''");
}
