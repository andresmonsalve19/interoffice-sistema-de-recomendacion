/**
 * Une la lista 1 y la lista 2 leídas de sus Excel en las filas de `context/data/listas-precios.csv`.
 * Las dos hojas deben tener exactamente las mismas filas, códigos, referencias, descripciones y
 * paquetes; solo cambia el precio (context/07). Cualquier diferencia es un error.
 */
import type { FilaLista, ListaLeida, Problema } from './leer-lista.js';

export interface FilaListas extends Omit<FilaLista, 'precio'> {
  precioLista1: number | null;
  precioLista2: number | null;
}

const CAMPOS = [
  'fila',
  'seccion',
  'grupo',
  'codigo',
  'referencia',
  'descripcion',
  'paquete',
] as const;

export function combinarListas(
  lista1: ListaLeida,
  lista2: ListaLeida,
): { filas: FilaListas[]; errores: Problema[] } {
  const errores: Problema[] = [];
  if (lista1.filas.length !== lista2.filas.length) {
    errores.push({
      fila: null,
      mensaje: `La lista 1 tiene ${lista1.filas.length} ítems y la lista 2 tiene ${lista2.filas.length}.`,
    });
  }
  const filas: FilaListas[] = [];
  const total = Math.min(lista1.filas.length, lista2.filas.length);
  for (let i = 0; i < total; i++) {
    const a = lista1.filas[i]!;
    const b = lista2.filas[i]!;
    const distintos = CAMPOS.filter((c) => a[c] !== b[c]);
    if (distintos.length > 0) {
      errores.push({
        fila: a.fila,
        mensaje: `Las listas no coinciden en ${distintos.join(', ')} (lista 2: fila ${b.fila}).`,
      });
      continue;
    }
    const { precio, ...resto } = a;
    filas.push({ ...resto, precioLista1: precio, precioLista2: b.precio });
  }
  return { filas, errores };
}

const ENCABEZADO = [
  'fila_excel',
  'seccion',
  'grupo',
  'codigo',
  'referencia',
  'descripcion',
  'precio_lista_1',
  'precio_lista_2',
  'paquete_precio',
];

/**
 * Un campo del CSV:
 * - Sin caracteres de control ni de formato, porque el CSV sale por la terminal (un ESC borraría
 *   líneas y un retorno escribiría encima). Los lectores solo dejan pasar los que son espacios
 *   (salto de línea, tabulador, retorno): cada uno queda como un espacio. Cualquier otro queda
 *   como "�".
 * - Un texto que empieza con = + - @ se abriría como fórmula en Excel u hojas de cálculo
 *   (inyección de fórmulas): se antepone un apóstrofo para que quede como texto.
 * - Se cita si tiene coma, comillas o punto y coma: en Colombia Excel separa el CSV por `;`, y
 *   `SILLA;=HIPERVINCULO(...)` abriría una celda que empieza con `=`.
 */
const campoCsv = (v: string | number | null) => {
  let s = (v === null ? '' : String(v)).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (c) =>
    /\s/.test(c) ? ' ' : '\uFFFD',
  );
  if (typeof v === 'string' && /^\s*[=+\-@]/.test(s)) s = `'${s}`;
  return /[",;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV UTF-8 con el formato de `context/data/listas-precios.csv`. */
export function listasACsv(filas: readonly FilaListas[]): string {
  const lineas = filas.map((f) =>
    [
      f.fila,
      f.seccion,
      f.grupo,
      f.codigo,
      f.referencia,
      f.descripcion,
      f.precioLista1,
      f.precioLista2,
      f.paquete,
    ]
      .map(campoCsv)
      .join(','),
  );
  return [ENCABEZADO.join(','), ...lineas].join('\n') + '\n';
}
