import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { SesionClienteModule } from '../sesion-cliente/sesion-cliente.module.js';
import { PreciosClienteController } from './precios-cliente.controller.js';
import { PreciosClienteService } from './precios-cliente.service.js';
import { ListasController } from './precios.controller.js';
import { ListasService } from './listas.service.js';
import { PreciosService } from './precios.service.js';

/**
 * Listas de precios y sus ítems (tarea 3.4) y los precios para el cliente con la lista de su
 * sesión (3.7). Requiere `PRISMA`, `ENTORNO` y `RELOJ` globales.
 */
@Module({
  imports: [AuditoriaModule, SesionClienteModule],
  controllers: [ListasController, PreciosClienteController],
  providers: [ListasService, PreciosService, PreciosClienteService],
})
export class PreciosModule {}
