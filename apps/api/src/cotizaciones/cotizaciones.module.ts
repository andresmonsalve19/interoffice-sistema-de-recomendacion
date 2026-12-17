import { Module } from '@nestjs/common';
import { AsesorModule } from '../asesor/asesor.module.js';
import { ENTORNO } from '../configuracion.js';
import type { Entorno } from '../entorno.js';
import { Huellas } from '../identificacion/huellas.js';
import { Limitador } from '../identificacion/limitador.js';
import { HUELLAS } from '../identificacion/tokens.js';
import { PreciosModule } from '../precios/precios.module.js';
import { SesionClienteModule } from '../sesion-cliente/sesion-cliente.module.js';
import {
  CarritoClienteController,
  CotizacionesClienteController,
} from './cotizaciones.controller.js';
import { CotizacionesService } from './cotizaciones.service.js';

/**
 * Carrito y cotización de la web del cliente (tarea 6.3, ADR-023). Usa el carrito del asesor
 * (5.2), los precios de la sesión (3.7) y el encolador del `ColaModule` (global) para el correo,
 * que envía el worker. Requiere `PRISMA`, `ENTORNO` y `RELOJ` globales.
 */
@Module({
  imports: [AsesorModule, PreciosModule, SesionClienteModule],
  controllers: [CarritoClienteController, CotizacionesClienteController],
  providers: [
    CotizacionesService,
    Limitador,
    {
      provide: HUELLAS,
      useFactory: (entorno: Entorno) => new Huellas(entorno.MASTER_KEY),
      inject: [ENTORNO],
    },
  ],
  exports: [CotizacionesService],
})
export class CotizacionesModule {}
