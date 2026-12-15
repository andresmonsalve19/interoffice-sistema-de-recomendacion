import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { ENTORNO } from '../configuracion.js';
import type { Entorno } from '../entorno.js';
import { Huellas } from '../identificacion/huellas.js';
import { Limitador } from '../identificacion/limitador.js';
import { HUELLAS } from '../identificacion/tokens.js';
import { SesionClienteModule } from '../sesion-cliente/sesion-cliente.module.js';
import { PreciosClienteController } from './precios-cliente.controller.js';
import { PreciosClienteService } from './precios-cliente.service.js';
import { ListasController } from './precios.controller.js';
import { ListasService } from './listas.service.js';
import { PreciosService } from './precios.service.js';

/**
 * Listas de precios y sus ítems (tarea 3.4) y los precios para el cliente con la lista de su
 * sesión (3.7), con sus límites. Exporta `PreciosClienteService` para las herramientas del
 * asesor (5.2). Requiere `PRISMA`, `ENTORNO` y `RELOJ` globales.
 */
@Module({
  imports: [AuditoriaModule, SesionClienteModule],
  controllers: [ListasController, PreciosClienteController],
  providers: [
    ListasService,
    PreciosService,
    PreciosClienteService,
    Limitador,
    {
      provide: HUELLAS,
      useFactory: (entorno: Entorno) => new Huellas(entorno.MASTER_KEY),
      inject: [ENTORNO],
    },
  ],
  exports: [PreciosClienteService],
})
export class PreciosModule {}
