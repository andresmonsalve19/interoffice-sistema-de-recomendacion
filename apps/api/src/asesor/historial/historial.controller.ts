import { Controller, Get, HttpCode, Inject, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { pipeId } from '../../comun/esquemas.js';
import { agruparIp } from '../../identificacion/ip.js';
import { Limitador, type Regla } from '../../identificacion/limitador.js';
import { GuardiaCliente, SesionDelCliente } from '../../sesion-cliente/guardia-cliente.js';
import type { SesionValidada } from '../../sesion-cliente/sesion-cliente.service.js';
import {
  type ConversacionAbierta,
  HistorialService,
  type ResumenConversacion,
} from './historial.service.js';

const MINUTO = 60_000;

/** Límites de «Conversaciones» (docs/03 §43). Valores provisionales (context/12 B91). */
export const REGLAS_HISTORIAL = {
  sesion: {
    nombre: 'historial-sesion',
    max: 120,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Ha abierto muchas conversaciones seguidas. Espere unos minutos.',
  },
  /** IPv6 agrupada por /64. Más alto: una oficina comparte la conexión. */
  ip: {
    nombre: 'historial-ip',
    max: 600,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Demasiadas consultas desde esta conexión. Espere unos minutos.',
  },
} as const satisfies Record<string, Regla>;

/** Las conversaciones guardadas del cliente: la lista y abrir una (ADR-037). */
@Controller('api/cliente/conversaciones')
@UseGuards(GuardiaCliente)
export class HistorialController {
  constructor(
    @Inject(HistorialService) private readonly historial: HistorialService,
    @Inject(Limitador) private readonly limitador: Limitador,
  ) {}

  private async limitar(sesion: SesionValidada, peticion: FastifyRequest): Promise<void> {
    await this.limitador.consumir([
      { regla: REGLAS_HISTORIAL.sesion, valor: sesion.id },
      { regla: REGLAS_HISTORIAL.ip, valor: agruparIp(peticion.ip) },
    ]);
  }

  @Get()
  async listar(
    @SesionDelCliente() sesion: SesionValidada,
    @Req() peticion: FastifyRequest,
  ): Promise<{ conversaciones: ResumenConversacion[] }> {
    await this.limitar(sesion, peticion);
    return { conversaciones: await this.historial.listar(sesion) };
  }

  /** POST: además de leerla, la pasa a esta sesión para seguirla. */
  @Post(':id/abrir')
  @HttpCode(200)
  async abrir(
    @Param('id', pipeId) id: string,
    @SesionDelCliente() sesion: SesionValidada,
    @Req() peticion: FastifyRequest,
  ): Promise<ConversacionAbierta> {
    await this.limitar(sesion, peticion);
    return this.historial.abrir(sesion, id);
  }
}
