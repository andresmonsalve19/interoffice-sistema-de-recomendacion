import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { CasosController } from './casos.controller.js';
import { CasosService } from './casos.service.js';
import { MemoriaService } from './memoria.service.js';

/**
 * La memoria de casos exitosos (tarea 7.5, ADR-029): el panel los crea y retira, y el chat los
 * busca. Requiere `PRISMA` global y el `IaModule` (global) de la app, del que usa el gateway.
 */
@Module({
  imports: [AuditoriaModule],
  controllers: [CasosController],
  providers: [CasosService, MemoriaService],
  exports: [MemoriaService],
})
export class MemoriaModule {}
