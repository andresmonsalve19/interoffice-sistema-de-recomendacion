import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import {
  ConversacionesController,
  CotizacionesController,
  RetroalimentacionController,
} from './conversaciones.controller.js';
import { ConversacionesService } from './conversaciones.service.js';

/** Conversaciones, cotizaciones y retroalimentación del admin (tarea 4.6). Requiere `PRISMA`. */
@Module({
  imports: [AuditoriaModule],
  controllers: [ConversacionesController, CotizacionesController, RetroalimentacionController],
  providers: [ConversacionesService],
})
export class ConversacionesModule {}
