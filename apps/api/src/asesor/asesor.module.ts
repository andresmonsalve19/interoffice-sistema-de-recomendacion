import { Module } from '@nestjs/common';
import { PreciosModule } from '../precios/precios.module.js';
import { SesionClienteModule } from '../sesion-cliente/sesion-cliente.module.js';
import { CarritoService } from './herramientas/carrito.service.js';
import { CatalogoAsesorService } from './herramientas/catalogo-asesor.service.js';
import { HerramientasAsesorService } from './herramientas/herramientas-asesor.service.js';

/**
 * El asesor del cliente (fase 5): por ahora sus herramientas (tarea 5.2). Requiere `PRISMA`,
 * `ENTORNO` y `RELOJ` globales y el `IaModule` (global) de la app, del que usa solo el gateway.
 */
@Module({
  imports: [PreciosModule, SesionClienteModule],
  providers: [CatalogoAsesorService, CarritoService, HerramientasAsesorService],
  exports: [HerramientasAsesorService, CarritoService],
})
export class AsesorModule {}
