/**
 * Lo que la consola del optimizador (`cli.ts`) valida antes de arrancar Nest, aparte para
 * probarlo sin correr la consola.
 */

/** Un entero de la consola dentro de un rango, o `undefined` si no vino; `null` si está mal. */
export function entero(
  valor: string | undefined,
  minimo: number,
  maximo: number,
): number | null | undefined {
  if (valor === undefined) return undefined;
  // Solo cifras: `Number` aceptaría «1e6», «0x10» o espacios.
  if (!/^\d{1,12}$/.test(valor)) return null;
  const numero = Number(valor);
  return Number.isSafeInteger(numero) && numero >= minimo && numero <= maximo ? numero : null;
}

/** El host de la BD (sin usuario ni clave) y si es de esta máquina. */
export function hostDeLaBd(url: string): { host: string; local: boolean } {
  if (!URL.canParse(url)) return { host: 'desconocido', local: false };
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  return { host, local: ['localhost', '127.0.0.1', '::1'].includes(host) };
}

/**
 * ¿Hay que pedir `--confirmar`? En producción, o con una BD que no es de esta máquina: ahí el
 * optimizador gasta del presupuesto real y escribe en una BD que importa.
 */
export function pideConfirmacion(nodeEnv: string, urlBd: string): boolean {
  return nodeEnv === 'production' || !hostDeLaBd(urlBd).local;
}
