import { Module } from '@nestjs/common';
import { GuardiaCliente } from './guardia-cliente.js';
import { SesionClienteService } from './sesion-cliente.service.js';

/**
 * La sesión del cliente para las rutas que usan su lista (tarea 3.7): el servicio que la revisa
 * y la guardia. Requiere `PRISMA`, `ENTORNO` y `RELOJ` globales.
 */
@Module({
  providers: [SesionClienteService, GuardiaCliente],
  exports: [SesionClienteService, GuardiaCliente],
})
export class SesionClienteModule {}
