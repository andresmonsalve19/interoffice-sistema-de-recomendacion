import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { type CuerpoError, ErrorApi } from './error-api.js';

/** Código y mensaje por estado HTTP. Los mensajes del framework (en inglés) nunca salen. */
const POR_ESTADO: Readonly<Record<number, readonly [string, string]>> = {
  400: ['solicitud_invalida', 'No pudimos procesar la solicitud.'],
  401: ['no_autenticado', 'Inicie sesión para continuar.'],
  403: ['prohibido', 'No tiene permiso para esta acción.'],
  404: ['no_encontrado', 'No encontramos lo que busca.'],
  405: ['metodo_no_permitido', 'Esta acción no está permitida aquí.'],
  409: ['conflicto', 'La información cambió mientras tanto. Recargue e intente de nuevo.'],
  413: ['demasiado_grande', 'Lo que envió es demasiado grande.'],
  415: ['tipo_no_admitido', 'El tipo de contenido no se admite.'],
  429: ['demasiadas_solicitudes', 'Demasiadas solicitudes. Intente de nuevo en unos minutos.'],
  503: ['no_disponible', 'El servicio no está disponible. Intente de nuevo más tarde.'],
};
const GENERICO_4XX = POR_ESTADO[400]!;
const INTERNO = ['interno', 'Ocurrió un error interno. Intente de nuevo más tarde.'] as const;

function estadoDe(error: unknown): number {
  if (error instanceof HttpException) return error.getStatus();
  // Errores propios de Fastify (cuerpo demasiado grande, JSON mal formado, tipo no admitido…).
  const codigo = (error as { statusCode?: unknown } | null)?.statusCode;
  if (typeof codigo === 'number' && Number.isInteger(codigo) && codigo >= 400 && codigo <= 599) {
    return codigo;
  }
  return HttpStatus.INTERNAL_SERVER_ERROR;
}

/**
 * Arma la respuesta de error con un formato único. Solo `ErrorApi` decide el mensaje;
 * de cualquier otro error sale el genérico del estado, para no filtrar detalles internos
 * (la causa original va solo a los logs, docs/03).
 */
export function cuerpoDeError(
  error: unknown,
  solicitud: string,
): { estado: number; cuerpo: CuerpoError } {
  const estado = estadoDe(error);
  if (error instanceof ErrorApi && estado < 500) {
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

/** Responde un error y, si es del servidor, lo registra completo en el log. */
export function responderError(error: unknown, peticion: FastifyRequest, respuesta: FastifyReply) {
  const { estado, cuerpo } = cuerpoDeError(error, peticion.id);
  if (estado >= 500) peticion.log.error({ err: error }, 'Error al atender la solicitud');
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
