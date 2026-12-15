import { normalizarEspacios } from '@interoffice/db';
import { tieneInvisibles } from '@interoffice/shared';
import { z } from 'zod';
import { ValidacionZod } from './validacion.js';

/**
 * Caracteres invisibles (`tieneInvisibles` de shared), salvo el salto de línea y la tabulación.
 * Estos textos llegan a los embeddings y al contexto de la IA: un texto escondido sería una vía
 * de inyección de instrucciones (auditorías de la 3.4 y la 3.5, OWASP LLM01). Los espacios ya
 * se normalizaron antes de revisar.
 */
const sinInvisibles = {
  message: 'Tiene caracteres invisibles; escríbalo de nuevo.',
} as const;
const visible = (valor: string | null) =>
  valor === null || !tieneInvisibles(valor, { saltos: true });

/** Texto de una línea: espacios colapsados y recortado, de 1 a `maximo` caracteres. */
export function texto(maximo: number) {
  return z
    .string()
    .max(maximo * 4)
    .transform(normalizarEspacios)
    .pipe(z.string().min(1).max(maximo).refine(visible, sinInvisibles));
}

/** Como `texto`, pero puede quedar vacío (p. ej. la página del catálogo de la semilla). */
export function textoPosiblementeVacio(maximo: number) {
  return z
    .string()
    .max(maximo * 4)
    .transform(normalizarEspacios)
    .pipe(z.string().max(maximo).refine(visible, sinInvisibles));
}

/** Texto largo (descripciones): se recorta, pero conserva los saltos de línea. */
export function textoLargo(maximo: number) {
  return z
    .string()
    .max(maximo * 4)
    .transform((valor) => valor.trim().replaceAll('\r\n', '\n'))
    .pipe(z.string().min(1).max(maximo).refine(visible, sinInvisibles));
}

/** Texto opcional que se puede borrar: `null` o vacío lo quitan. */
export function textoOpcional(maximo: number) {
  return z
    .union([z.null(), z.string().max(maximo * 4)])
    .transform((valor) => (valor === null ? null : normalizarEspacios(valor) || null))
    .pipe(z.string().max(maximo).nullable().refine(visible, sinInvisibles));
}

/**
 * Un UUID, en minúsculas: PostgreSQL los devuelve así (`id::text`) y un mismo id escrito con
 * mayúsculas no debe contar como otro (revisión de la 3.4).
 */
export const uuid = () => z.uuid().transform((valor) => valor.toLowerCase());

/** Id de una ruta (`/productos/:id`): un UUID; si no lo es, 400 sin consultar la BD. */
export const pipeId = new ValidacionZod(uuid());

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
