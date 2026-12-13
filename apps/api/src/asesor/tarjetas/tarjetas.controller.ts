import { Body, Controller, HttpCode, Inject, Logger, Post, Req, UseGuards } from '@nestjs/common';
import { MAX_IDS_TARJETAS } from '@interoffice/shared';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { uuid } from '../../comun/esquemas.js';
import { ValidacionZod } from '../../comun/validacion.js';
import { agruparIp } from '../../identificacion/ip.js';
import { Limitador, type Regla } from '../../identificacion/limitador.js';
import { GuardiaCliente, SesionDelCliente } from '../../sesion-cliente/guardia-cliente.js';
import type { SesionValidada } from '../../sesion-cliente/sesion-cliente.service.js';
import { TarjetasService } from './tarjetas.service.js';

const MINUTO = 60_000;

/**
 * Límites de las tarjetas (docs/03 §29). Traen el precio de la lista del cliente, así que van
 * como los de los precios: no le impiden ver lo suyo, pero frenan una descarga en ráfagas.
 * Una respuesta del asesor pide una consulta. Valores provisionales (context/12 B35).
 */
export const REGLAS_TARJETAS = {
  sesion: {
    nombre: 'tarjetas-sesion',
    max: 60,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Demasiadas consultas de productos. Espere unos minutos.',
  },
  /** IPv6 agrupada por /64. Más alto: una oficina comparte la conexión. */
  ip: {
    nombre: 'tarjetas-ip',
    max: 300,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Demasiadas consultas de productos desde esta conexión. Espere unos minutos.',
  },
} as const satisfies Record<string, Regla>;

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
    this.registro.log(`Tarjetas: sesión ${sesion.id}, ${cuerpo.ids.length} ids`);
    return { tarjetas: await this.tarjetas.paraSesion(sesion, cuerpo.ids) };
  }
}
