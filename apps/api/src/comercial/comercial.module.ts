import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { ComercialController } from './comercial.controller.js';
import { ComercialService } from './comercial.service.js';

/**
 * Ajustes de comercial (context/12 B4). Requiere `PRISMA` global y el módulo de autenticación
 * del admin en la app (la guardia y la sesión).
 */
@Module({
  imports: [AuditoriaModule],
  controllers: [ComercialController],
  providers: [ComercialService],
})
export class ComercialModule {}
