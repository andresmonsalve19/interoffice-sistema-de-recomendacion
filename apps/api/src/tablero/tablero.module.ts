import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { ENTORNO } from '../configuracion.js';
import type { Entorno } from '../entorno.js';
import { Huellas } from '../identificacion/huellas.js';
import { Limitador } from '../identificacion/limitador.js';
import { HUELLAS } from '../identificacion/tokens.js';
import { TableroController } from './tablero.controller.js';
import { TableroService } from './tablero.service.js';

/**
 * Tablero del Inicio del panel (etapa 9, ADR-044). Requiere `PRISMA`, `ENTORNO` y `RELOJ` globales y el
 * módulo de autenticación del admin en la app (la guardia y la sesión).
 */
@Module({
  imports: [AuditoriaModule],
  controllers: [TableroController],
  providers: [
    TableroService,
    Limitador,
    {
      provide: HUELLAS,
      useFactory: (entorno: Entorno) => new Huellas(entorno.MASTER_KEY),
      inject: [ENTORNO],
    },
  ],
})
export class TableroModule {}
