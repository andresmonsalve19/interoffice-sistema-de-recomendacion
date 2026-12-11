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
 * Un texto que empieza con = + - @ (o tabulador / retorno) se abriría como fórmula en Excel u
 * hojas de cálculo (inyección de fórmulas): se antepone un apóstrofo para que quede como texto.
 */
const campoCsv = (v: string | number | null) => {
  let s = v === null ? '' : String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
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
