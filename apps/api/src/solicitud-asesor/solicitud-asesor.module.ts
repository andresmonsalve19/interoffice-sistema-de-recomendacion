import { Module } from '@nestjs/common';
import { ENTORNO } from '../configuracion.js';
import { CotizacionesModule } from '../cotizaciones/cotizaciones.module.js';
import type { Entorno } from '../entorno.js';
import { Huellas } from '../identificacion/huellas.js';
import { Limitador } from '../identificacion/limitador.js';
import { HUELLAS } from '../identificacion/tokens.js';
import { SesionClienteModule } from '../sesion-cliente/sesion-cliente.module.js';
import { SolicitudAsesorController } from './solicitud-asesor.controller.js';
import { SolicitudAsesorService } from './solicitud-asesor.service.js';

/**
 * «Contactar asesor» (ADR-050). Requiere `PRISMA`, `ENTORNO` y `RELOJ` globales y el encolador del
 * `ColaModule` (global): el correo lo envía el worker.
 */
@Module({
  imports: [CotizacionesModule, SesionClienteModule],
  controllers: [SolicitudAsesorController],
  providers: [
    SolicitudAsesorService,
    Limitador,
    {
      provide: HUELLAS,
      useFactory: (entorno: Entorno) => new Huellas(entorno.MASTER_KEY),
      inject: [ENTORNO],
    },
  ],
})
export class SolicitudAsesorModule {}
