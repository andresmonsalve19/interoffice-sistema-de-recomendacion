import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { MAX_UNIDADES_LINEA } from '@interoffice/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { campos } from '../clientes/clientes.esquemas.js';
import { pipeId, uuid } from '../comun/esquemas.js';
import { ValidacionZod } from '../comun/validacion.js';
import { agruparIp } from '../identificacion/ip.js';
import { Limitador, type Regla } from '../identificacion/limitador.js';
import { GuardiaCliente, SesionDelCliente } from '../sesion-cliente/guardia-cliente.js';
import type { SesionValidada } from '../sesion-cliente/sesion-cliente.service.js';
import { CotizacionesService } from './cotizaciones.service.js';

const MINUTO = 60_000;
const HORA = 60 * MINUTO;

/**
 * Límites del carrito y la cotización (docs/03 §30). El correo sale a una dirección que puede
 * escribir quien no verificó el código: los topes por sesión, conexión y destino frenan que la
 * web se use para mandar correos a terceros. Valores provisionales (context/12 B62).
 */
export const REGLAS_COTIZACION = {
  carritoSesion: {
    nombre: 'carrito-sesion',
    max: 120,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Demasiados cambios en la cotización. Espere unos minutos.',
  },
  cotizarSesion: {
    nombre: 'cotizar-sesion',
    max: 5,
    ventanaMs: HORA,
    mensaje: 'Ya envió varias cotizaciones. Intente de nuevo en una hora.',
  },
  /** IPv6 agrupada por /64. Más alto: una oficina comparte la conexión. */
  cotizarIp: {
    nombre: 'cotizar-ip',
    max: 20,
    ventanaMs: HORA,
    mensaje: 'Demasiadas cotizaciones desde esta conexión. Intente más tarde.',
  },
  /** Por correo de destino (se guarda su huella, no el correo). */
  cotizarCorreo: {
    nombre: 'cotizar-correo',
    max: 10,
    ventanaMs: 24 * HORA,
    mensaje: 'Ese correo ya recibió varias cotizaciones hoy. Intente mañana.',
  },
  pdfSesion: {
    nombre: 'cotizacion-pdf-sesion',
    max: 30,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Demasiadas descargas. Espere unos minutos.',
  },
} as const satisfies Record<string, Regla>;

/** Como la herramienta del cotizador (ADR-017): un producto o un paquete, uno solo. */
const esquemaLinea = z
  .strictObject({
    productoId: uuid().optional(),
    paqueteId: uuid().optional(),
    cantidad: z.int().min(0).max(MAX_UNIDADES_LINEA),
  })
  .refine((e) => (e.productoId === undefined) !== (e.paqueteId === undefined), {
    error: 'Indique productoId o paqueteId, uno solo.',
  });

/** Sin precios ni lista: los pone el servidor. El correo, solo en la sesión sin código. */
const esquemaCotizacion = z.strictObject({
  correo: campos.correo.optional(),
  conversacionId: uuid().optional(),
});

/** Carrito de la web del cliente (tarea 6.3). */
@Controller('api/cliente/carrito')
@UseGuards(GuardiaCliente)
export class CarritoClienteController {
  constructor(
    @Inject(CotizacionesService) private readonly cotizaciones: CotizacionesService,
    @Inject(Limitador) private readonly limitador: Limitador,
  ) {}

  @Get()
  async ver(@SesionDelCliente() sesion: SesionValidada) {
    await this.limitador.consumir([{ regla: REGLAS_COTIZACION.carritoSesion, valor: sesion.id }]);
    return this.cotizaciones.carrito(sesion);
  }

  @Put()
  async fijar(
    @Body(new ValidacionZod(esquemaLinea)) cuerpo: z.output<typeof esquemaLinea>,
    @SesionDelCliente() sesion: SesionValidada,
  ) {
    await this.limitador.consumir([{ regla: REGLAS_COTIZACION.carritoSesion, valor: sesion.id }]);
    return this.cotizaciones.fijar(sesion, cuerpo);
  }
}

/** Cotizaciones de la web del cliente (tarea 6.3): enviar y descargar el PDF. */
@Controller('api/cliente/cotizaciones')
@UseGuards(GuardiaCliente)
export class CotizacionesClienteController {
  constructor(
    @Inject(CotizacionesService) private readonly cotizaciones: CotizacionesService,
    @Inject(Limitador) private readonly limitador: Limitador,
  ) {}

  @Post()
  @HttpCode(201)
  async crear(
    @Body(new ValidacionZod(esquemaCotizacion)) cuerpo: z.output<typeof esquemaCotizacion>,
    @SesionDelCliente() sesion: SesionValidada,
    @Req() peticion: FastifyRequest,
  ) {
    const entradas: { regla: Regla; valor: string }[] = [
      { regla: REGLAS_COTIZACION.cotizarSesion, valor: sesion.id },
      { regla: REGLAS_COTIZACION.cotizarIp, valor: agruparIp(peticion.ip) },
    ];
    // El destino de la sesión verificada es su correo registrado: su tope ya es el de la sesión.
    if (cuerpo.correo !== undefined) {
      entradas.push({ regla: REGLAS_COTIZACION.cotizarCorreo, valor: cuerpo.correo });
    }
    const usados = await this.limitador.consumir(entradas);
    try {
      return await this.cotizaciones.crear(sesion, cuerpo);
    } catch (error) {
      // Un carrito que no se podía enviar o un dato que falta no gasta el cupo.
      await this.limitador.liberar(usados);
      throw error;
    }
  }

  @Get(':id/pdf')
  async pdf(
    @Param('id', pipeId) id: string,
    @SesionDelCliente() sesion: SesionValidada,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    await this.limitador.consumir([{ regla: REGLAS_COTIZACION.pdfSesion, valor: sesion.id }]);
    const { nombre, datos } = await this.cotizaciones.pdf(sesion, id);
    respuesta.header('content-type', 'application/pdf');
    respuesta.header('content-disposition', `attachment; filename="${nombre}"`);
    respuesta.header('cache-control', 'no-store');
    return datos;
  }
}
