import { Controller, Get, HttpException, HttpStatus, Inject } from '@nestjs/common';
import { type ReporteSalud, SaludService } from './salud.service.js';

/** Healthcheck para Docker, Caddy y Uptime Kuma. No expone versiones ni detalles internos. */
@Controller('health')
export class SaludController {
  constructor(@Inject(SaludService) private readonly salud: SaludService) {}

  @Get()
  async revisar(): Promise<ReporteSalud> {
    const reporte = await this.salud.revisar();
    if (reporte.estado !== 'ok') {
      throw new HttpException(reporte, HttpStatus.SERVICE_UNAVAILABLE);
    }
    return reporte;
  }
}
