import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { TableroController } from './tablero.controller.js';
import { TableroService } from './tablero.service.js';

/**
 * Tablero del Inicio del panel (etapa 9, ADR-044). Requiere `PRISMA` y `RELOJ` globales y el
 * módulo de autenticación del admin en la app (la guardia y la sesión).
 */
@Module({
  imports: [AuditoriaModule],
  controllers: [TableroController],
  providers: [TableroService],
})
export class TableroModule {}
