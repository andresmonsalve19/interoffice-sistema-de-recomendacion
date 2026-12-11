import type { PipeTransform } from '@nestjs/common';
import { z } from 'zod';
import { type DetalleError, ErrorApi } from './error-api.js';

// Mensajes de Zod en español. No incluyen el valor recibido, solo el tipo o la regla.
z.config(z.locales.es());

/** Tope de detalles por respuesta: un cuerpo enorme no debe producir una respuesta enorme. */
export const MAX_DETALLES = 20;
const MAX_MENSAJE = 200;
/** Un segmento de la ruta del campo que no parece un nombre de campo se muestra como `*`. */
const SEGMENTO = /^[\w-]{1,40}$/;

function recortar(texto: string, maximo: number): string {
  return texto.length > maximo ? `${texto.slice(0, maximo - 1)}…` : texto;
}

/**
 * Convierte los problemas de Zod en detalles sin valores recibidos. Las claves también son
 * datos del cliente (`{"900123456": 1}`): las desconocidas no se nombran y en la ruta del
 * campo solo aparecen las que parecen nombres de campo.
 */
export function detallesDe(error: z.ZodError): DetalleError[] {
  return error.issues.slice(0, MAX_DETALLES).map((problema) => ({
    campo: problema.path
      .map((segmento) => {
        const texto = String(segmento);
        return SEGMENTO.test(texto) ? texto : '*';
      })
      .join('.'),
    mensaje:
      problema.code === 'unrecognized_keys'
        ? 'Hay campos que no se esperaban.'
        : recortar(problema.message, MAX_MENSAJE),
  }));
}

/**
 * Valida una entrada con un esquema de Zod (de `@interoffice/shared` cuando lo comparte el
 * frontend): `@Body(new ValidacionZod(esquema))`. Devuelve el dato ya transformado por el
 * esquema. Los esquemas de entrada son estrictos (`z.strictObject`), sin `looseObject`,
 * `passthrough` ni `record` que dejen pasar campos que nadie revisó (docs/03 §10).
 */
export class ValidacionZod<T extends z.ZodType> implements PipeTransform<
  unknown,
  Promise<z.output<T>>
> {
  constructor(private readonly esquema: T) {}

  async transform(valor: unknown): Promise<z.output<T>> {
    const resultado = await this.esquema.safeParseAsync(valor);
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
