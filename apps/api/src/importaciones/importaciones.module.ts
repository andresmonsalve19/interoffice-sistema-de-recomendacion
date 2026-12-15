import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { ImportacionesController } from './importaciones.controller.js';
import { ImportacionesService } from './importaciones.service.js';

/**
 * Importación masiva (tarea 3.5). Requiere `PRISMA`, `ENTORNO` y `RELOJ` globales y el
 * encolador del `ColaModule` (global).
 */
@Module({
  imports: [AuditoriaModule],
  controllers: [ImportacionesController],
  providers: [ImportacionesService],
})
export class ImportacionesModule {}
