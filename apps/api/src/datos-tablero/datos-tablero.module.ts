import { Module } from '@nestjs/common';
import { ENTORNO } from '../configuracion.js';
import { CotizacionesModule } from '../cotizaciones/cotizaciones.module.js';
import type { Entorno } from '../entorno.js';
import { Huellas } from '../identificacion/huellas.js';
import { Limitador } from '../identificacion/limitador.js';
import { HUELLAS } from '../identificacion/tokens.js';
import { SesionClienteModule } from '../sesion-cliente/sesion-cliente.module.js';
import { ContactoClicController, VisitaController } from './datos-tablero.controller.js';
import { DatosTableroService } from './datos-tablero.service.js';

/**
 * Lo que la web manda para el tablero del Inicio (docs/11 etapa 8, ADR-043). Requiere `PRISMA`,
 * `ENTORNO` y `RELOJ` globales.
 */
@Module({
  imports: [CotizacionesModule, SesionClienteModule],
  controllers: [VisitaController, ContactoClicController],
  providers: [
    DatosTableroService,
    Limitador,
    {
      provide: HUELLAS,
      useFactory: (entorno: Entorno) => new Huellas(entorno.MASTER_KEY),
      inject: [ENTORNO],
    },
  ],
})
export class DatosTableroModule {}
