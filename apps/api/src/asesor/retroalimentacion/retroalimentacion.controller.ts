import { ErrorApi } from '../../comun/error-api.js';
import { AjustesService } from '../../ajustes/ajustes.service.js';
import { Body, Controller, HttpCode, Inject, Post, Req, UseGuards } from '@nestjs/common';
import { LARGO_MAXIMO_COMENTARIO } from '@interoffice/shared';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { textoLargo, uuid } from '../../comun/esquemas.js';
import { ValidacionZod } from '../../comun/validacion.js';
import { agruparIp } from '../../identificacion/ip.js';
import { Limitador, type Regla } from '../../identificacion/limitador.js';
import { GuardiaCliente, SesionDelCliente } from '../../sesion-cliente/guardia-cliente.js';
import type { SesionValidada } from '../../sesion-cliente/sesion-cliente.service.js';
import { RetroalimentacionService } from './retroalimentacion.service.js';

const MINUTO = 60_000;

/** Límites de la calificación (docs/03 §31). Valores provisionales (context/12 B64). */
export const REGLAS_RETROALIMENTACION = {
  sesion: {
    nombre: 'retroalimentacion-sesion',
    max: 60,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Ha calificado muchas veces seguidas. Espere unos minutos.',
  },
  /** IPv6 agrupada por /64. Más alto: una oficina comparte la conexión. */
  ip: {
    nombre: 'retroalimentacion-ip',
    max: 300,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Demasiadas calificaciones desde esta conexión. Espere unos minutos.',
  },
} as const satisfies Record<string, Regla>;

const esquemaVoto = z
  .strictObject({
    conversacionId: uuid(),
    mensajeId: uuid(),
    valor: z.enum(['UP', 'DOWN']),
    comentario: textoLargo(LARGO_MAXIMO_COMENTARIO).optional(),
  })
  // El comentario va solo con 👎 («¿Qué le faltó?», ADR-024): con 👍 no se guarda texto libre.
  .refine((voto) => voto.comentario === undefined || voto.valor === 'DOWN', {
    path: ['comentario'],
    message: 'El comentario va solo con 👎.',
  });

/** 👍 o 👎 a una respuesta del asesor, con un comentario opcional (tarea 6.4, ADR-024). */
@Controller('api/cliente/retroalimentacion')
@UseGuards(GuardiaCliente)
export class RetroalimentacionController {
  constructor(
    @Inject(RetroalimentacionService) private readonly retro: RetroalimentacionService,
    @Inject(Limitador) private readonly limitador: Limitador,
    @Inject(AjustesService) private readonly ajustes: AjustesService,
  ) {}

  @Post()
  @HttpCode(204)
  async votar(
    @Body(new ValidacionZod(esquemaVoto)) cuerpo: z.output<typeof esquemaVoto>,
    @SesionDelCliente() sesion: SesionValidada,
    @Req() peticion: FastifyRequest,
  ): Promise<void> {
    const { largoComentario } = await this.ajustes.leer('clientes');
    if (cuerpo.comentario !== undefined && cuerpo.comentario.length > largoComentario) {
      throw new ErrorApi(
        400,
        'comentario_largo',
        `El comentario puede tener hasta ${largoComentario} caracteres.`,
      );
    }
    await this.limitador.consumir([
      { regla: REGLAS_RETROALIMENTACION.sesion, valor: sesion.id },
      { regla: REGLAS_RETROALIMENTACION.ip, valor: agruparIp(peticion.ip) },
    ]);
    await this.retro.votar(sesion, cuerpo);
  }
}
