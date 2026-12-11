import { z } from 'zod';

/** Páginas de los listados del admin (tablas de la fase 4). */
export const POR_PAGINA = { defecto: 50, maximo: 100 } as const;

/** Parámetros `pagina` y `porPagina` de un listado (van en la query, como texto). */
export const camposPaginacion = {
  pagina: z.coerce.number().int().min(1).max(10_000).default(1),
  porPagina: z.coerce.number().int().min(1).max(POR_PAGINA.maximo).default(POR_PAGINA.defecto),
};

export interface Paginacion {
  pagina: number;
  porPagina: number;
}

/** `skip` y `take` de Prisma para una página. */
export function rango({ pagina, porPagina }: Paginacion): { skip: number; take: number } {
  return { skip: (pagina - 1) * porPagina, take: porPagina };
}

export interface Pagina<T> extends Paginacion {
  filas: T[];
  total: number;
}

/** Texto de búsqueda de un listado: recortado y con tope; vacío es como no mandarlo. */
export const textoBusqueda = z
  .string()
  .trim()
  .max(100)
  .transform((texto) => texto || undefined)
  .optional();

/** Booleano de la query (`true` o `false`, nada más). */
export const booleanoQuery = z.enum(['true', 'false']).transform((texto) => texto === 'true');
