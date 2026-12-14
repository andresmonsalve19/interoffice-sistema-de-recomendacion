import { HttpStatus, NotFoundException } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorNoDisponible } from './error-api.js';
import { responderError } from './errores.js';

const reportarError = vi.hoisted(() => vi.fn());
vi.mock('@interoffice/shared/errores-remotos', () => ({ reportarError }));

function simular() {
  const peticion = { id: 'req-7', log: { error: vi.fn() } } as unknown as FastifyRequest;
  const estado = vi.fn();
  const respuesta = { sent: false, send: vi.fn() } as unknown as FastifyReply & {
    send: ReturnType<typeof vi.fn>;
  };
  Object.assign(respuesta, {
    status: (codigo: number) => {
      estado(codigo);
      return respuesta;
    },
  });
  return { peticion, respuesta, estado };
}

beforeEach(() => reportarError.mockClear());

describe('responderError y Sentry (8.5)', () => {
  it('reporta un error interno con el id de la solicitud', () => {
    const { peticion, respuesta, estado } = simular();
    const error = new Error('falla con ana@correo.co');
    responderError(error, peticion, respuesta);
    expect(estado).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(reportarError).toHaveBeenCalledWith(error, { solicitud: 'req-7' });
  });

  it('no reporta los errores de la persona (4xx)', () => {
    const { peticion, respuesta, estado } = simular();
    responderError(new NotFoundException(), peticion, respuesta);
    expect(estado).toHaveBeenCalledWith(404);
    expect(reportarError).not.toHaveBeenCalled();
  });

  it('no reporta un servicio no disponible a propósito', () => {
    const { peticion, respuesta } = simular();
    responderError(
      new ErrorNoDisponible('ia_detenida', 'La IA está en pausa.'),
      peticion,
      respuesta,
    );
    expect(reportarError).not.toHaveBeenCalled();
  });
});
