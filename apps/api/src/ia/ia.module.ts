import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { AgentesService } from './agentes.service.js';
import { ClavesService } from './claves.service.js';
import { AgentesController, ClavesController, PromptsController } from './ia.controller.js';
import { PromptsService } from './prompts.service.js';

/**
 * Configuración de la IA desde el admin (tarea 4.4): claves de los proveedores, modelo por
 * agente y prompts versionados. Exporta `ClavesService` para el gateway de la fase 5.
 * Requiere `PRISMA` y `ENTORNO` globales.
 */
@Module({
  imports: [AuditoriaModule],
  controllers: [ClavesController, AgentesController, PromptsController],
  providers: [ClavesService, AgentesService, PromptsService],
  exports: [ClavesService],
})
export class IaModule {}
