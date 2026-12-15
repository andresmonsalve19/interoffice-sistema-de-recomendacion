/**
 * Topes del catálogo que comparten el CRUD del admin y la importación por Excel: un valor que
 * entra por un camino debe poder editarse por el otro (auditoría de la 3.5).
 */

/** Precio unitario máximo en COP sin IVA: con el IVA sigue cabiendo en un `Int` de 32 bits. */
export const PRECIO_MAXIMO = 1_000_000_000;

/** Unidades máximas en inventario de un producto. */
export const STOCK_MAXIMO = 10_000_000;

/** Largo máximo de la nota del stock (llega a la IA). */
export const LARGO_MAXIMO_NOTA_STOCK = 300;
