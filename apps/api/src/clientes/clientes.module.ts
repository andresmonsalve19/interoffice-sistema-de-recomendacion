import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { ClientesController } from './clientes.controller.js';
import { ClientesService } from './clientes.service.js';

/** Clientes del admin (tarea 3.4). Requiere `PRISMA` global. */
@Module({
  imports: [AuditoriaModule],
  controllers: [ClientesController],
  providers: [ClientesService],
})
export class ClientesModule {}
