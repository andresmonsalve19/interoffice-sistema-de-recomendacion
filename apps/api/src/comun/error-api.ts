import { HttpException } from '@nestjs/common';

/** Detalle de un campo inválido: nunca lleva el valor recibido (puede ser un documento o un correo). */
export interface DetalleError {
  campo: string;
  mensaje: string;
}

/** Cuerpo de toda respuesta de error de la API. */
export interface CuerpoError {
  error: string;
  mensaje: string;
  detalles?: DetalleError[];
  /** Solo en errores internos: el id de la solicitud, para buscarla en los logs. */
  solicitud?: string;
}

/**
 * Error con código estable (para el frontend) y mensaje en español (para la persona).
 * Es la única forma de responder un error desde un controlador o un servicio.
 */
export class ErrorApi extends HttpException {
  constructor(
    estado: number,
    readonly codigo: string,
    readonly mensaje: string,
    readonly detalles?: DetalleError[],
  ) {
    super(mensaje, estado);
  }
}

/**
 * Un 503 que no es una falla sino un estado que la persona debe conocer (la IA detenida por el
 * tope de gasto, tarea 5.5): a diferencia de los demás 5xx, el cliente ve su código y su
 * mensaje, y no va al log como error. El mensaje lo escribimos nosotros: nunca un detalle interno.
 */
export class ErrorNoDisponible extends ErrorApi {
  constructor(codigo: string, mensaje: string) {
    super(503, codigo, mensaje);
  }
}
