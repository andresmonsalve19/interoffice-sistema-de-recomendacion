import type { FastifyReply, FastifyRequest } from 'fastify';

/**
 * Una línea por solicitud, con el patrón de la ruta (`/api/clientes/:id`) y no la URL
 * recibida: así no entra al log un dato del path ni el texto que mande un escáner.
 */
export function registrarSolicitud(peticion: FastifyRequest, respuesta: FastifyReply) {
  const ruta = peticion.routeOptions.url ?? '(sin ruta)';
  // El healthcheck corre cada pocos segundos: solo se registra cuando falla.
  if (ruta === '/api/health' && respuesta.statusCode < 400) return;
  peticion.log.info(
    {
      metodo: peticion.method,
      ruta,
      estado: respuesta.statusCode,
      ms: Math.round(respuesta.elapsedTime),
    },
    'Solicitud atendida',
  );
}
