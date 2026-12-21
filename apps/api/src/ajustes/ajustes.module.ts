import { Global, Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { AjustesController } from './ajustes.controller.js';
import { AjustesService } from './ajustes.service.js';
import { TextosLegalesService } from './textos-legales.service.js';

/**
 * Ajustes de «Configuración» (etapa 7, ADR-042). Global: los leen la autenticación del admin,
 * el asesor, las importaciones, la IA y los correos. Requiere `PRISMA`, `ENTORNO` y `RELOJ`.
 */
@Global()
@Module({
  imports: [AuditoriaModule],
  controllers: [AjustesController],
  providers: [AjustesService, TextosLegalesService],
  exports: [AjustesService, TextosLegalesService],
})
export class AjustesModule {}
