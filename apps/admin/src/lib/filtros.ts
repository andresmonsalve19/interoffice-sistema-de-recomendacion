/**
 * Filtros y página de los listados, en la dirección (`?q=…&pagina=2`): así se comparten, se
 * recargan y el botón «Atrás» vuelve al filtro anterior. Lo que viene en la dirección se revisa
 * antes de usarlo: un valor que no es de la lista o no tiene la forma se ignora, en vez de
 * mandarlo a la API para que responda 400.
 */

/** Texto libre (hasta 100 caracteres, como `textoBusqueda` de la API), un UUID o un valor fijo. */
export type TipoFiltro = 'texto' | 'uuid' | readonly string[];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LARGO_TEXTO = 100;

/** ¿Tiene forma de UUID? (los ids de la BD; la API los revisa de nuevo). */
export function esUuid(texto: string | undefined): texto is string {
  return texto !== undefined && UUID.test(texto);
}

export const PAGINA_MAXIMA = 10_000;

export type Filtros<K extends string> = Record<K, string>;

/** Lee los filtros de la dirección; uno ausente o inválido queda vacío. */
export function leerFiltros<K extends string>(
  parametros: Pick<URLSearchParams, 'get'>,
  definicion: Record<K, TipoFiltro>,
): Filtros<K> {
  const filtros = {} as Filtros<K>;
  for (const clave of Object.keys(definicion) as K[]) {
    const tipo = definicion[clave];
    const valor = (parametros.get(clave) ?? '').trim();
    const valido =
      tipo === 'texto'
        ? valor.length <= LARGO_TEXTO
        : tipo === 'uuid'
          ? UUID.test(valor)
          : tipo.includes(valor);
    filtros[clave] = valido ? valor : '';
  }
  return filtros;
}

/** Página de la dirección: un entero de 1 a 10 000; si no, la primera. */
export function leerPagina(parametros: Pick<URLSearchParams, 'get'>, clave = 'pagina'): number {
  const texto = parametros.get(clave) ?? '';
  if (!/^\d{1,5}$/.test(texto)) return 1;
  const pagina = Number(texto);
  return pagina >= 1 && pagina <= PAGINA_MAXIMA ? pagina : 1;
}

/**
 * `?a=1&b=2` con los valores no vacíos, en el orden dado (vacío si no queda ninguno). La
 * página 1 no se escribe: es la de defecto.
 */
export function consulta(valores: Record<string, string | number | null | undefined>): string {
  const parametros = new URLSearchParams();
  for (const [clave, valor] of Object.entries(valores)) {
    if (valor === null || valor === undefined || valor === '') continue;
    if (clave === 'pagina' && valor === 1) continue;
    parametros.set(clave, String(valor));
  }
  const texto = parametros.toString();
  return texto ? `?${texto}` : '';
}

/** ¿Hay algún filtro puesto? */
export function hayFiltros(filtros: Record<string, string>): boolean {
  return Object.values(filtros).some((valor) => valor !== '');
}

/** Cuántas páginas hay (al menos una, aunque no haya filas). */
export function totalPaginas(total: number, porPagina: number): number {
  return Math.max(1, Math.ceil(total / porPagina));
}
