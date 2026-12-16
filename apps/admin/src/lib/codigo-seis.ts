/**
 * Lógica de las 6 casillas del código de la app (componentes/codigo-seis.tsx), sin React: cada
 * número queda en su casilla. El valor guardado lleva `_` en las vacías, así borrar o escribir en
 * medio no corre los demás.
 */
export const LARGO_CODIGO = 6;
const VACIA = '_';

export type Casillas = readonly string[];

/** Las 6 casillas de un valor guardado (`'12_456'`, `'123456'` o `''`). */
export function casillasDe(valor: string): string[] {
  return Array.from({ length: LARGO_CODIGO }, (_, i) => {
    const caracter = valor[i] ?? '';
    return /\d/.test(caracter) ? caracter : '';
  });
}

/** El valor que se guarda: `_` en las casillas vacías; `''` si todas lo están. */
export function valorDe(casillas: Casillas): string {
  return casillas.every((c) => c === '') ? '' : casillas.map((c) => c || VACIA).join('');
}

/** Solo los números escritos, en orden (lo que se envía). */
export function digitosDe(casillas: Casillas): string {
  return casillas.join('');
}

/**
 * Escribe en la casilla `indice`. Un código completo (lo pegado o lo que ofrece el teléfono)
 * llena todas desde la primera; si no, los números van desde esa casilla hacia adelante.
 * Devuelve las casillas y a cuál pasa el foco.
 */
export function escribir(
  casillas: Casillas,
  indice: number,
  texto: string,
): { casillas: string[]; foco: number } {
  const numeros = texto.replace(/\D/g, '');
  const nuevas = [...casillas];
  if (numeros.length === 0) return { casillas: nuevas, foco: indice };
  if (numeros.length >= LARGO_CODIGO) {
    const completo = numeros.slice(0, LARGO_CODIGO).split('');
    return { casillas: completo, foco: LARGO_CODIGO - 1 };
  }
  const desde = Math.min(Math.max(indice, 0), LARGO_CODIGO - 1);
  const caben = numeros.slice(0, LARGO_CODIGO - desde);
  for (let i = 0; i < caben.length; i++) nuevas[desde + i] = caben[i] ?? '';
  return { casillas: nuevas, foco: Math.min(desde + caben.length, LARGO_CODIGO - 1) };
}

/**
 * Retroceso: borra el número de la casilla; si ya estaba vacía, borra el de la anterior y pasa
 * a ella.
 */
export function borrar(casillas: Casillas, indice: number): { casillas: string[]; foco: number } {
  const nuevas = [...casillas];
  if (nuevas[indice]) {
    nuevas[indice] = '';
    return { casillas: nuevas, foco: indice };
  }
  if (indice === 0) return { casillas: nuevas, foco: 0 };
  nuevas[indice - 1] = '';
  return { casillas: nuevas, foco: indice - 1 };
}

/**
 * Lo que se escribió en una casilla, a partir de su contenido nuevo: el número que agregó la
 * persona (aunque la casilla ya tuviera uno) o, si llegó un código entero, todo.
 */
export function escritoEn(anterior: string, contenido: string): string {
  const numeros = contenido.replace(/\D/g, '');
  if (numeros.length >= LARGO_CODIGO) return numeros;
  if (!anterior) return numeros.slice(-1);
  const sinAnterior = numeros.replace(anterior, '');
  return (sinAnterior || numeros).slice(-1);
}
