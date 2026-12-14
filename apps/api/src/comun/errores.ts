import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { reportarError } from '@interoffice/shared/errores-remotos';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { type CuerpoError, ErrorApi, ErrorNoDisponible } from './error-api.js';

/** Código y mensaje por estado HTTP. Los mensajes del framework (en inglés) nunca salen. */
const POR_ESTADO: Readonly<Record<number, readonly [string, string]>> = {
  400: ['solicitud_invalida', 'No pudimos procesar la solicitud.'],
  401: ['no_autenticado', 'Inicie sesión para continuar.'],
  403: ['prohibido', 'No tiene permiso para esta acción.'],
  404: ['no_encontrado', 'No encontramos lo que busca.'],
  405: ['metodo_no_permitido', 'Esta acción no está permitida aquí.'],
  409: ['conflicto', 'La información cambió mientras tanto. Recargue e intente de nuevo.'],
  413: ['demasiado_grande', 'Lo que envió es demasiado grande.'],
  414: ['demasiado_grande', 'Lo que envió es demasiado grande.'],
  415: ['tipo_no_admitido', 'El tipo de contenido no se admite.'],
  429: ['demasiadas_solicitudes', 'Demasiadas solicitudes. Intente de nuevo en unos minutos.'],
  503: ['no_disponible', 'El servicio no está disponible. Intente de nuevo más tarde.'],
};
const GENERICO_4XX = POR_ESTADO[400]!;
const INTERNO = ['interno', 'Ocurrió un error interno. Intente de nuevo más tarde.'] as const;

const esEstadoDeError = (estado: unknown): estado is number =>
  typeof estado === 'number' && Number.isInteger(estado) && estado >= 400 && estado <= 599;

/**
 * Estado de la respuesta. Solo se respeta el de un `HttpException` y el de un error propio
 * de Fastify (código `FST_…`: JSON mal formado, cuerpo muy grande, tipo no admitido…).
 * Un error de otra librería con `statusCode` (p. ej. el 401 de un proveedor de IA con la
 * clave vencida) es un error interno: va al log y el cliente no lo confunde con su sesión.
 */
function estadoDe(error: unknown): number {
  if (error instanceof HttpException) {
    const estado = error.getStatus();
    return esEstadoDeError(estado) ? estado : HttpStatus.INTERNAL_SERVER_ERROR;
  }
  const { code, statusCode } = (error ?? {}) as { code?: unknown; statusCode?: unknown };
  if (typeof code === 'string' && code.startsWith('FST_') && esEstadoDeError(statusCode)) {
    return statusCode;
  }
  return HttpStatus.INTERNAL_SERVER_ERROR;
}

/**
 * Arma la respuesta de error con un formato único. Solo `ErrorApi` decide el mensaje;
 * de cualquier otro error sale el genérico del estado, para no filtrar detalles internos
 * (el error va solo a los logs, docs/03 §10).
 */
export function cuerpoDeError(
  error: unknown,
  solicitud: string,
): { estado: number; cuerpo: CuerpoError } {
  const estado = estadoDe(error);
  // `ErrorNoDisponible` es un estado que la persona debe conocer, no una falla (error-api.ts).
  if (error instanceof ErrorApi && (estado < 500 || error instanceof ErrorNoDisponible)) {
    const cuerpo: CuerpoError = { error: error.codigo, mensaje: error.mensaje };
    if (error.detalles?.length) cuerpo.detalles = error.detalles;
    return { estado, cuerpo };
  }
  if (estado < 500) {
    const [codigo, mensaje] = POR_ESTADO[estado] ?? GENERICO_4XX;
    return { estado, cuerpo: { error: codigo, mensaje } };
  }
  const [codigo, mensaje] = POR_ESTADO[estado] ?? INTERNO;
  return { estado, cuerpo: { error: codigo, mensaje, solicitud } };
}

/**
 * Responde un error y, si es del servidor, lo registra completo en el log y lo reporta a Sentry
 * (8.5: solo el tipo, el código y la pila, con el id de la solicitud para buscarla en el log).
 */
export function responderError(error: unknown, peticion: FastifyRequest, respuesta: FastifyReply) {
  const { estado, cuerpo } = cuerpoDeError(error, peticion.id);
  if (estado >= 500 && !(error instanceof ErrorNoDisponible)) {
    peticion.log.error({ err: error }, 'Error al atender la solicitud');
    reportarError(error, { solicitud: String(peticion.id) });
  }
  // Un controlador que ya respondió y luego falla: queda el log, no se responde dos veces.
  if (respuesta.sent) return respuesta;
  return respuesta.status(estado).send(cuerpo);
}

/** Filtro global de Nest: todo error que salga de un controlador pasa por aquí. */
@Catch()
export class FiltroErrores implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    void responderError(error, http.getRequest<FastifyRequest>(), http.getResponse<FastifyReply>());
  }
}
