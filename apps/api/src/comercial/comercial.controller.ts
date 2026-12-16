import { Body, Controller, Get, Inject, Put } from '@nestjs/common';
import { z } from 'zod';
import { type Actor, ActorAdmin, Reautenticacion } from '../auth-admin/guardia.js';
import { campos } from '../clientes/clientes.esquemas.js';
import { ValidacionZod } from '../comun/validacion.js';
import { ComercialService } from './comercial.service.js';

/** `null` quita la copia: las cotizaciones salen solo al cliente. */
const esquemaAjustes = z.strictObject({
  correoCopiaCotizaciones: campos.correo.nullable(),
});

/** Ajustes de comercial del panel (context/12 B4). */
@Controller('admin-api/configuracion/comercial')
export class ComercialController {
  constructor(@Inject(ComercialService) private readonly comercial: ComercialService) {}

  @Get()
  ver() {
    return this.comercial.ver();
  }

  /**
   * Cambia a quién le llega la copia de cada cotización, con los datos del cliente y sus
   * precios: exige reautenticación y queda en la auditoría.
   */
  @Put()
  @Reautenticacion()
  guardar(
    @Body(new ValidacionZod(esquemaAjustes)) cuerpo: z.output<typeof esquemaAjustes>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.comercial.guardar(cuerpo.correoCopiaCotizaciones, actor);
  }
}
