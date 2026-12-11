import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { ListasController } from './precios.controller.js';
import { ListasService } from './listas.service.js';
import { PreciosService } from './precios.service.js';

/** Listas de precios y sus ítems (tarea 3.4). Requiere `PRISMA` global. */
@Module({
  imports: [AuditoriaModule],
  controllers: [ListasController],
  providers: [ListasService, PreciosService],
})
export class PreciosModule {}
