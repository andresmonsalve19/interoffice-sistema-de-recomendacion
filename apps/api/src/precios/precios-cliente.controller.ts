import { Body, Controller, HttpCode, Inject, Logger, Post, Req, UseGuards } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { uuid } from '../comun/esquemas.js';
import { ValidacionZod } from '../comun/validacion.js';
import { agruparIp } from '../identificacion/ip.js';
import { Limitador, type Regla } from '../identificacion/limitador.js';
import { GuardiaCliente, SesionDelCliente } from '../sesion-cliente/guardia-cliente.js';
import type { SesionValidada } from '../sesion-cliente/sesion-cliente.service.js';
import { PreciosClienteService } from './precios-cliente.service.js';

/** Tope de ids por solicitud: una tarjeta, un carrito o una comparación. */
export const MAX_IDS_PRECIOS = 50;

const MINUTO = 60_000;

/**
 * Límites de la consulta de precios (docs/03 §16). No impiden que un cliente vea su lista, que
 * es suya, pero frenan que se descargue en ráfagas. Las tarjetas (6.2) usan el mismo cupo.
 * Valores provisionales (context/12 B35).
 */
export const REGLAS_PRECIOS = {
  sesion: {
    nombre: 'precios-sesion',
    max: 60,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Demasiadas consultas de productos y precios. Espere unos minutos.',
  },
  /** IPv6 agrupada por /64. Más alto: una oficina comparte la conexión. */
  ip: {
    nombre: 'precios-ip',
    max: 300,
    ventanaMs: 10 * MINUTO,
    mensaje:
      'Demasiadas consultas de productos y precios desde esta conexión. Espere unos minutos.',
  },
} as const satisfies Record<string, Regla>;

/**
 * Solo los ids: el esquema es estricto, así que un `priceListId` (o cualquier otro campo) en el
 * cuerpo es 400. La lista la pone el servidor. `uuid()` los pasa a minúsculas: la respuesta los
 * devuelve así (la web usa los ids tal como se los da la API).
 */
const esquemaPrecios = z.strictObject({
  ids: z.array(uuid()).min(1).max(MAX_IDS_PRECIOS),
});

/** Precios de la web del cliente (tarea 3.7). POST para llevar la lista de ids en el cuerpo. */
@Controller('api/cliente/precios')
@UseGuards(GuardiaCliente)
export class PreciosClienteController {
  private readonly registro = new Logger(PreciosClienteController.name);

  constructor(
    @Inject(PreciosClienteService) private readonly precios: PreciosClienteService,
    @Inject(Limitador) private readonly limitador: Limitador,
  ) {}

  @Post()
  @HttpCode(200)
  async consultar(
    @Body(new ValidacionZod(esquemaPrecios)) cuerpo: z.output<typeof esquemaPrecios>,
    @SesionDelCliente() sesion: SesionValidada,
    @Req() peticion: FastifyRequest,
  ) {
    await this.limitador.consumir([
      { regla: REGLAS_PRECIOS.sesion, valor: sesion.id },
      { regla: REGLAS_PRECIOS.ip, valor: agruparIp(peticion.ip) },
    ]);
    // Para ver un raspado: la sesión (id interno, sin datos del cliente) y cuántos ids pidió.
    this.registro.log(`Precios: sesión ${sesion.id}, ${cuerpo.ids.length} ids`);
    return { precios: await this.precios.paraSesion(sesion, cuerpo.ids) };
  }
}
