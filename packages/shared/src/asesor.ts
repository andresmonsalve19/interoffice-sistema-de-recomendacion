/**
 * Lo que comparten la API y la web del cliente sobre el chat del asesor y sus tarjetas de
 * producto (tarea 6.2, ADR-022).
 */

/** Largo máximo de un mensaje del cliente al asesor. */
export const LARGO_MAXIMO_MENSAJE_CHAT = 2000;

/** Tope de ids por consulta de tarjetas: las de una respuesta o una comparación. */
export const MAX_IDS_TARJETAS = 20;

/**
 * IVA de los precios de las listas, en por ciento: «Precios mas IVA 19%» (context/07). Los
 * precios de la BD no lo incluyen.
 */
export const TASA_IVA = 19;

/**
 * El IVA de un valor en pesos, redondeado al peso: los precios en COP no llevan centavos. El
 * redondeo es provisional hasta que Interoffice lo confirme (context/12 B58).
 */
export function ivaDe(sinIva: number): number {
  return Math.round((sinIva * TASA_IVA) / 100);
}

/** El valor con el IVA incluido. */
export function conIva(sinIva: number): number {
  return sinIva + ivaDe(sinIva);
}

/** Los estados de inventario (context/09). */
export type EstadoProducto = 'DISPONIBLE' | 'AGOTADO' | 'PROXIMAMENTE' | 'NO_APLICA';

/**
 * Una tarjeta de producto o de paquete para la web, con el precio de la lista de la sesión:
 * `POST /api/cliente/tarjetas`. Sin stock (solo el estado) y sin otra lista.
 */
export interface TarjetaProducto {
  id: string;
  tipo: 'producto' | 'paquete';
  /** Del producto; en un paquete, sus referencias unidas con « + ». */
  referencia: string;
  nombre: string;
  codigo: string | null;
  /** El nombre de la categoría (en un paquete, la de su primer producto). */
  categoria: string;
  estado: EstadoProducto;
  /** Solo si llega próximamente y la fecha no ha pasado (AAAA-MM-DD). */
  disponibleDesde: string | null;
  caracteristicas: string[];
  mecanismo: string | null;
  brazo: string | null;
  /** Ruta relativa a `/api/cliente/imagenes/`. */
  imagen: { ruta: string; alt: string } | null;
  /** Solo en un paquete: los productos que trae. */
  items: { id: string; referencia: string; nombre: string }[];
  /** COP sin IVA, o `null` si la lista no tiene precio para él (la web ofrece el contacto). */
  precioSinIva: number | null;
}
