import { normalizarEspacios } from '@interoffice/db';
import { z } from 'zod';
import { ValidacionZod } from './validacion.js';

/** Texto de una línea: espacios colapsados y recortado, de 1 a `maximo` caracteres. */
export function texto(maximo: number) {
  return z
    .string()
    .max(maximo * 4)
    .transform(normalizarEspacios)
    .pipe(z.string().min(1).max(maximo));
}

/** Texto largo (descripciones): se recorta, pero conserva los saltos de línea. */
export function textoLargo(maximo: number) {
  return z
    .string()
    .max(maximo * 4)
    .transform((valor) => valor.trim())
    .pipe(z.string().min(1).max(maximo));
}

/** Texto opcional que se puede borrar: `null` o vacío lo quitan. */
export function textoOpcional(maximo: number) {
  return z
    .union([z.null(), z.string().max(maximo * 4)])
    .transform((valor) => (valor === null ? null : normalizarEspacios(valor) || null))
    .pipe(z.string().max(maximo).nullable());
}

/** Id de una ruta (`/productos/:id`): un UUID; si no lo es, 400 sin consultar la BD. */
export const pipeId = new ValidacionZod(z.uuid());

/** Un cuerpo de edición debe traer al menos un campo. */
export function conAlgunCampo<T extends z.ZodObject>(esquema: T) {
  return esquema.refine((valor) => Object.keys(valor).length > 0, {
    message: 'No hay nada que cambiar.',
  });
}

/** Los campos de una edición: cada uno puede faltar (no se toca). */
export type Edicion<T> = { [K in keyof T]?: T[K] | undefined };

/** Sin los campos `undefined`: Prisma los rechaza con `exactOptionalPropertyTypes`. */
export function definidos<T extends object>(
  objeto: T,
): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(objeto).filter(([, valor]) => valor !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}
