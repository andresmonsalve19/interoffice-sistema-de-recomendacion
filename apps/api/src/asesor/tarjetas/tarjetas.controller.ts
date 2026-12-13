import { Body, Controller, HttpCode, Inject, Logger, Post, Req, UseGuards } from '@nestjs/common';
import { MAX_IDS_TARJETAS } from '@interoffice/shared';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { uuid } from '../../comun/esquemas.js';
import { ValidacionZod } from '../../comun/validacion.js';
import { agruparIp } from '../../identificacion/ip.js';
import { Limitador } from '../../identificacion/limitador.js';
import { REGLAS_PRECIOS } from '../../precios/precios-cliente.controller.js';
import { GuardiaCliente, SesionDelCliente } from '../../sesion-cliente/guardia-cliente.js';
import type { SesionValidada } from '../../sesion-cliente/sesion-cliente.service.js';
import { TarjetasService } from './tarjetas.service.js';

/**
 * Las tarjetas traen el mismo precio que `/api/cliente/precios`, así que comparten su cupo
 * (docs/03 §16 y §29): repartir las consultas entre las dos rutas no da el doble. Una
 * respuesta del asesor pide una consulta. Valores provisionales (context/12 B35).
 */
export const REGLAS_TARJETAS = REGLAS_PRECIOS;

/** Solo los ids: la lista la pone el servidor (un campo más es 400). */
const esquemaTarjetas = z.strictObject({
  ids: z.array(uuid()).min(1).max(MAX_IDS_TARJETAS),
});

/** Tarjetas de producto de la web del cliente (tarea 6.2, ADR-022). */
@Controller('api/cliente/tarjetas')
@UseGuards(GuardiaCliente)
export class TarjetasController {
  private readonly registro = new Logger(TarjetasController.name);

  constructor(
    @Inject(TarjetasService) private readonly tarjetas: TarjetasService,
    @Inject(Limitador) private readonly limitador: Limitador,
  ) {}

  @Post()
  @HttpCode(200)
  async consultar(
    @Body(new ValidacionZod(esquemaTarjetas)) cuerpo: z.output<typeof esquemaTarjetas>,
    @SesionDelCliente() sesion: SesionValidada,
    @Req() peticion: FastifyRequest,
  ) {
    await this.limitador.consumir([
      { regla: REGLAS_TARJETAS.sesion, valor: sesion.id },
      { regla: REGLAS_TARJETAS.ip, valor: agruparIp(peticion.ip) },
    ]);
    // El mismo formato que los precios: un raspado se ve sumando las dos rutas por sesión.
    this.registro.log(`Tarjetas: sesión ${sesion.id}, ${cuerpo.ids.length} ids`);
    return { tarjetas: await this.tarjetas.paraSesion(sesion, cuerpo.ids) };
  }
}
