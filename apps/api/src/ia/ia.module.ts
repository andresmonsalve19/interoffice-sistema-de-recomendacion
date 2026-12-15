import { type DynamicModule, Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { AgentesService } from './agentes.service.js';
import { ClavesService } from './claves.service.js';
import { GatewayIaService, OPCIONES_GATEWAY, type OpcionesGateway } from './gateway.service.js';
import {
  AgentesController,
  ClavesController,
  ModelosController,
  PreciosController,
  PromptsController,
  PropuestasController,
} from './ia.controller.js';
import { PreciosService } from './precios.service.js';
import {
  OPCIONES_PRESUPUESTO,
  OPCIONES_PRESUPUESTO_DEFECTO,
  type OpcionesPresupuesto,
  PresupuestoService,
} from './presupuesto.service.js';
import { PromptsService } from './prompts.service.js';
import { PropuestasService } from './propuestas.service.js';

/**
 * Configuración de la IA desde el admin (tarea 4.4: claves de los proveedores, modelo por
 * agente y prompts versionados) y el gateway que la usa (tarea 5.1). Es global: exporta
 * `GatewayIaService` a los agentes y herramientas de la fase 5 sin que importen otra vez el
 * módulo (otra instancia registraría sus rutas dos veces). Solo el gateway: `ClavesService`
 * devuelve claves en claro y no se exporta (docs/03 §20). Requiere `PRISMA` y `ENTORNO` globales.
 */
@Module({})
export class IaModule {
  static con(
    opciones: OpcionesGateway & { presupuesto?: Partial<OpcionesPresupuesto> } = {},
  ): DynamicModule {
    const { presupuesto, ...gateway } = opciones;
    return {
      module: IaModule,
      global: true,
      imports: [AuditoriaModule],
      controllers: [
        ClavesController,
        ModelosController,
        AgentesController,
        PromptsController,
        PreciosController,
        PropuestasController,
      ],
      providers: [
        ClavesService,
        AgentesService,
        PromptsService,
        PropuestasService,
        PreciosService,
        GatewayIaService,
        PresupuestoService,
        { provide: OPCIONES_GATEWAY, useValue: gateway },
        {
          provide: OPCIONES_PRESUPUESTO,
          useValue: { ...OPCIONES_PRESUPUESTO_DEFECTO, ...presupuesto },
        },
      ],
      exports: [GatewayIaService],
    };
  }
}
