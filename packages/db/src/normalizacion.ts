/**
 * Normalización compartida por el seed (tarea 2.2) y los importadores de Excel (2.3–2.4).
 * Define las claves naturales del catálogo (ADR-003): si el seed y un importador normalizan
 * distinto, un UPSERT no encuentra la fila y crea un duplicado. Por eso viven aquí, una vez.
 */

/** Colapsa espacios repetidos y recorta ("SILLA  ISO GIRATORIAS" → "SILLA ISO GIRATORIAS"). */
export function normalizarEspacios(texto: string): string {
  return texto.replace(/\s+/g, ' ').trim();
}

/** Slug ASCII en minúsculas, sin tildes: para categorías. */
export function slug(texto: string): string {
  return normalizarEspacios(texto)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Código de la lista: vacío o solo espacios = sin código (context/12 A3). */
export function normalizarCodigo(codigo: string | null | undefined): string | null {
  const limpio = normalizarEspacios(codigo ?? '');
  return limpio === '' ? null : limpio;
}

/**
 * Clave natural de un producto: (código, referencia). Va como JSON para que ningún texto del
 * archivo la confunda: con un separador, el código "A|B" y la referencia "C" daban la misma clave
 * que el código "A" y la referencia "B|C".
 */
export function claveProducto(codigo: string | null, referencia: string): string {
  return JSON.stringify([codigo, normalizarEspacios(referencia)]);
}

/** Clave estable de un paquete: los códigos que lo forman, ordenados (independiente de filas). */
export function clavePaquete(codigos: readonly (string | null)[]): string {
  if (codigos.length < 2) throw new Error('Un paquete necesita al menos dos ítems.');
  if (codigos.some((c) => c === null)) {
    throw new Error('Un paquete no puede tener ítems sin código.');
  }
  return `PAQ:${[...(codigos as string[])].sort().join('+')}`;
}
