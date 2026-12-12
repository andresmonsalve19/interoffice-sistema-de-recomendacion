import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { ENCOLADOR, type Encolador, EncoladorPgBoss } from './cola.js';
import { ImportacionesController } from './importaciones.controller.js';
import { ImportacionesService } from './importaciones.service.js';

/**
 * Importación masiva (tarea 3.5). Requiere `PRISMA`, `ENTORNO` y `RELOJ` globales. Las pruebas
 * pasan otro encolador (`con(encolador)`); si no, se encola con pg-boss.
 */
@Module({})
export class ImportacionesModule {
  static con(encolador?: Encolador): DynamicModule {
    const proveedor: Provider =
      encolador === undefined
        ? { provide: ENCOLADOR, useClass: EncoladorPgBoss }
        : { provide: ENCOLADOR, useValue: encolador };
    return {
      module: ImportacionesModule,
      imports: [AuditoriaModule],
      controllers: [ImportacionesController],
      providers: [ImportacionesService, proveedor],
    };
  }
}
