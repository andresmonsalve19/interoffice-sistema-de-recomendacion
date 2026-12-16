import { Controller, Get, Inject } from '@nestjs/common';
import { PanelService } from './panel.service.js';

/** Datos del marco del panel: los totales del menú lateral (docs/11, etapa 1). */
@Controller('admin-api/panel')
export class PanelController {
  constructor(@Inject(PanelService) private readonly panel: PanelService) {}

  /** Con la sesión completa del admin, como toda ruta de `/admin-api` (guardia global). */
  @Get('conteos')
  conteos() {
    return this.panel.conteos();
  }
}
