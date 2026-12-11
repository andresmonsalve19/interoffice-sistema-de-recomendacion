import type { PipeTransform } from '@nestjs/common';
import { z } from 'zod';
import { type DetalleError, ErrorApi } from './error-api.js';

// Mensajes de Zod en español. No incluyen el valor recibido, solo el tipo o la regla.
z.config(z.locales.es());

/** Tope de detalles por respuesta: un cuerpo enorme no debe producir una respuesta enorme. */
export const MAX_DETALLES = 20;
const MAX_CAMPO = 100;
const MAX_MENSAJE = 200;

function recortar(texto: string, maximo: number): string {
  return texto.length > maximo ? `${texto.slice(0, maximo - 1)}…` : texto;
}

/** Convierte los problemas de Zod en detalles sin valores recibidos. */
export function detallesDe(error: z.ZodError): DetalleError[] {
  return error.issues.slice(0, MAX_DETALLES).map((problema) => ({
    campo: recortar(problema.path.map(String).join('.'), MAX_CAMPO),
    mensaje: recortar(problema.message, MAX_MENSAJE),
  }));
}

/**
 * Valida una entrada con un esquema de Zod (de `@interoffice/shared` cuando lo comparte el
 * frontend): `@Body(new ValidacionZod(esquema))`. Devuelve el dato ya transformado por el esquema.
 */
export class ValidacionZod<T extends z.ZodType> implements PipeTransform<unknown, z.output<T>> {
  constructor(private readonly esquema: T) {}

  transform(valor: unknown): z.output<T> {
    const resultado = this.esquema.safeParse(valor);
    if (!resultado.success) {
      throw new ErrorApi(
        400,
        'entrada_invalida',
        'Revise los datos enviados.',
        detallesDe(resultado.error),
      );
    }
    return resultado.data;
  }
}
