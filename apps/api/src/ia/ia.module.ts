import { type DynamicModule, Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { AgentesService } from './agentes.service.js';
import { ClavesService } from './claves.service.js';
import { GatewayIaService, OPCIONES_GATEWAY, type OpcionesGateway } from './gateway.service.js';
import { AgentesController, ClavesController, PromptsController } from './ia.controller.js';
import { PromptsService } from './prompts.service.js';

/**
 * Configuración de la IA desde el admin (tarea 4.4: claves de los proveedores, modelo por
 * agente y prompts versionados) y el gateway que la usa (tarea 5.1). Exporta `GatewayIaService`
 * para los agentes de la fase 5. Requiere `PRISMA` y `ENTORNO` globales.
 */
@Module({})
export class IaModule {
  static con(opciones: OpcionesGateway = {}): DynamicModule {
    return {
      module: IaModule,
      imports: [AuditoriaModule],
      controllers: [ClavesController, AgentesController, PromptsController],
      providers: [
        ClavesService,
        AgentesService,
        PromptsService,
        GatewayIaService,
        { provide: OPCIONES_GATEWAY, useValue: opciones },
      ],
      exports: [ClavesService, GatewayIaService],
    };
  }
}
