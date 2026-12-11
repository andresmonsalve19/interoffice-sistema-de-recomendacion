import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthAdminController } from './auth-admin.controller.js';
import { AuthAdminService } from './auth-admin.service.js';
import { CuentaController } from './cuenta.controller.js';
import { GuardiaAdmin } from './guardia.js';

/**
 * Autenticación del admin. Recibe el proveedor del repositorio (`REPOSITORIO_AUTH`): Prisma en
 * la app y uno en memoria en las pruebas de HTTP. Requiere `ENTORNO` y `RELOJ` globales.
 */
@Module({})
export class AuthAdminModule {
  static con(repositorio: Provider): DynamicModule {
    return {
      module: AuthAdminModule,
      controllers: [AuthAdminController, CuentaController],
      providers: [
        repositorio,
        AuthAdminService,
        // Global: toda ruta bajo /admin-api pasa por la guardia, se declare o no.
        { provide: APP_GUARD, useClass: GuardiaAdmin },
      ],
      exports: [AuthAdminService],
    };
  }
}
