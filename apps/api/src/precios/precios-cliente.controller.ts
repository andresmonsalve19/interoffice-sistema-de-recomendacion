import { Body, Controller, HttpCode, Inject, Post, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { uuid } from '../comun/esquemas.js';
import { ValidacionZod } from '../comun/validacion.js';
import { GuardiaCliente, SesionDelCliente } from '../sesion-cliente/guardia-cliente.js';
import type { SesionValidada } from '../sesion-cliente/sesion-cliente.service.js';
import { PreciosClienteService } from './precios-cliente.service.js';

/** Tope de ids por solicitud: una tarjeta, un carrito o una comparación. */
export const MAX_IDS_PRECIOS = 50;

/**
 * Solo los ids: el esquema es estricto, así que un `priceListId` (o cualquier otro campo) en el
 * cuerpo es 400. La lista la pone el servidor.
 */
const esquemaPrecios = z.strictObject({
  ids: z.array(uuid()).min(1).max(MAX_IDS_PRECIOS),
});

/** Precios de la web del cliente (tarea 3.7). POST para llevar la lista de ids en el cuerpo. */
@Controller('api/cliente/precios')
@UseGuards(GuardiaCliente)
export class PreciosClienteController {
  constructor(@Inject(PreciosClienteService) private readonly precios: PreciosClienteService) {}

  @Post()
  @HttpCode(200)
  async consultar(
    @Body(new ValidacionZod(esquemaPrecios)) cuerpo: z.output<typeof esquemaPrecios>,
    @SesionDelCliente() sesion: SesionValidada,
  ) {
    return { precios: await this.precios.paraSesion(sesion, cuerpo.ids) };
  }
}
