import { Controller, Get, HttpStatus, Inject, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { type ReporteSalud, SaludService } from './salud.service.js';

/**
 * Healthcheck para Docker, Caddy, el deploy y Uptime Kuma.
 * Rutas públicas bajo /api/* (docs/02-arquitectura.md); no expone versiones ni detalles internos.
 */
@Controller('api/health')
export class SaludController {
  constructor(@Inject(SaludService) private readonly salud: SaludService) {}

  @Get()
  async revisar(@Res({ passthrough: true }) respuesta: FastifyReply): Promise<ReporteSalud> {
    const reporte = await this.salud.revisar();
    if (reporte.estado !== 'ok') respuesta.status(HttpStatus.SERVICE_UNAVAILABLE);
    return reporte;
  }
}
