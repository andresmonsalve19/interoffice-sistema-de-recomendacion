import { type DynamicModule, Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { ConexionCostosService } from './conexion-costos.service.js';
import { GastoController } from './gasto.controller.js';
import {
  GastoService,
  OPCIONES_GASTO,
  OPCIONES_GASTO_DEFECTO,
  type OpcionesGasto,
} from './gasto.service.js';

/**
 * Tablero de gasto de la IA (tarea 4.5): resumen, flujo en vivo (SSE) y presupuesto. Requiere
 * `PRISMA` global y el módulo de autenticación del admin en la app (la guardia y la sesión).
 */
@Module({})
export class GastoModule {
  static con(opciones: Partial<OpcionesGasto> = {}): DynamicModule {
    return {
      module: GastoModule,
      imports: [AuditoriaModule],
      controllers: [GastoController],
      providers: [
        GastoService,
        ConexionCostosService,
        { provide: OPCIONES_GASTO, useValue: { ...OPCIONES_GASTO_DEFECTO, ...opciones } },
      ],
    };
  }
}
