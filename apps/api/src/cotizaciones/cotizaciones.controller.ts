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
import { buzonDe, MAX_UNIDADES_LINEA } from '@interoffice/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { pipeId, uuid } from '../comun/esquemas.js';
import { ValidacionZod } from '../comun/validacion.js';
import { agruparIp } from '../identificacion/ip.js';
import { ErrorLimite, Limitador, type Regla } from '../identificacion/limitador.js';
import { GuardiaCliente, SesionDelCliente } from '../sesion-cliente/guardia-cliente.js';
import type { SesionValidada } from '../sesion-cliente/sesion-cliente.service.js';
import { CotizacionesService } from './cotizaciones.service.js';

const MINUTO = 60_000;
const HORA = 60 * MINUTO;

/** La clave del tope global: uno solo para todas las sesiones. */
const TODAS = 'todas';

/**
 * Límites del carrito y la cotización (docs/03 §30). El correo sale siempre al correo registrado
 * del cliente, pero sin el código basta el documento para pedirlo: los topes por sesión,
 * conexión, buzón de destino y el global diario frenan que la web se use para llenarle el buzón
 * a un cliente y que se gaste la cuota del proveedor de la que también salen los códigos.
 * Valores provisionales (context/12 B62, B63).
 *
 * Los de sesión y conexión niegan la cotización (429). Los del correo sin código
 * (`TOPES_CORREO`) solo dejan la cotización sin correo: nadie se queda sin cotizar porque otro
 * gastó el cupo. Los nombres de las reglas no cambian: son las claves de los conteos guardados.
 */
export const REGLAS_COTIZACION = {
  carritoSesion: {
    nombre: 'carrito-sesion',
    max: 120,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Demasiados cambios en la cotización. Espere unos minutos.',
  },
  /** IPv6 agrupada por /64. Varias sesiones desde una conexión no multiplican los cambios. */
  carritoIp: {
    nombre: 'carrito-ip',
    max: 600,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Demasiados cambios en la cotización desde esta conexión. Espere unos minutos.',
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
  /**
   * Por buzón de destino (`buzonDe`: sin `+etiqueta` y, en Gmail, sin puntos). Se guarda su
   * huella, no el correo.
   */
  cotizarCorreo: {
    nombre: 'cotizar-correo',
    max: 10,
    ventanaMs: 24 * HORA,
    mensaje: 'Ese correo ya recibió varias cotizaciones hoy. Intente mañana.',
  },
  /**
   * Correos sin código desde una conexión en un día (IPv6 por /64): una sola conexión no se lleva
   * el cupo global.
   */
  cotizarEscritoIp: {
    nombre: 'cotizar-escrito-ip',
    max: 20,
    ventanaMs: 24 * HORA,
    mensaje: 'Esta conexión ya envió varias cotizaciones por correo hoy.',
  },
  /**
   * Todas las cotizaciones de sesiones sin código, en un día. Lo comparten todos los clientes de
   * la lista 1. Por debajo de la cuota diaria del proveedor (context/12
   * C3): si alguien abusa, los códigos siguen saliendo.
   */
  cotizarEscritoGlobal: {
    nombre: 'cotizar-escrito-global',
    max: 100,
    ventanaMs: 24 * HORA,
    mensaje:
      'Por hoy no podemos enviar más cotizaciones por correo. Escríbale a comercial o intente ' +
      'mañana.',
  },
  pdfSesion: {
    nombre: 'cotizacion-pdf-sesion',
    max: 30,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Demasiadas descargas. Espere unos minutos.',
  },
  /** El PDF se genera en la API: varias sesiones desde una conexión no lo multiplican. */
  pdfIp: {
    nombre: 'cotizacion-pdf-ip',
    max: 60,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Demasiadas descargas desde esta conexión. Espere unos minutos.',
  },
} as const satisfies Record<string, Regla>;

/** Los topes que, llenos, dejan la cotización sin correo en lugar de negarla. */
const TOPES_CORREO = new Set<string>([
  REGLAS_COTIZACION.cotizarCorreo.nombre,
  REGLAS_COTIZACION.cotizarEscritoIp.nombre,
  REGLAS_COTIZACION.cotizarEscritoGlobal.nombre,
]);

/**
 * Como la herramienta del cotizador (ADR-017): un producto o un paquete, uno solo. `cantidad`
 * deja ese número de unidades; `sumar` las suma a las que ya hay (el botón «Agregar»).
 */
const esquemaLinea = z
  .strictObject({
    productoId: uuid().optional(),
    paqueteId: uuid().optional(),
    cantidad: z.int().min(0).max(MAX_UNIDADES_LINEA).optional(),
    sumar: z.int().min(1).max(MAX_UNIDADES_LINEA).optional(),
  })
  .refine((e) => (e.productoId === undefined) !== (e.paqueteId === undefined), {
    error: 'Indique productoId o paqueteId, uno solo.',
  })
  .refine((e) => (e.cantidad === undefined) !== (e.sumar === undefined), {
    error: 'Indique cantidad o sumar, uno solo.',
  });

/** Sin precios, lista ni correo: los pone el servidor (el correo es el registrado). */
const esquemaCotizacion = z.strictObject({
  conversacionId: uuid().optional(),
});

function topesCarrito(sesion: SesionValidada, peticion: FastifyRequest) {
  return [
    { regla: REGLAS_COTIZACION.carritoSesion, valor: sesion.id },
    { regla: REGLAS_COTIZACION.carritoIp, valor: agruparIp(peticion.ip) },
  ];
}

/** Carrito de la web del cliente (tarea 6.3). */
@Controller('api/cliente/carrito')
@UseGuards(GuardiaCliente)
export class CarritoClienteController {
  constructor(
    @Inject(CotizacionesService) private readonly cotizaciones: CotizacionesService,
    @Inject(Limitador) private readonly limitador: Limitador,
  ) {}

  @Get()
  async ver(@SesionDelCliente() sesion: SesionValidada, @Req() peticion: FastifyRequest) {
    await this.limitador.consumir(topesCarrito(sesion, peticion));
    return this.cotizaciones.carrito(sesion);
  }

  @Put()
  async fijar(
    @Body(new ValidacionZod(esquemaLinea)) cuerpo: z.output<typeof esquemaLinea>,
    @SesionDelCliente() sesion: SesionValidada,
    @Req() peticion: FastifyRequest,
  ) {
    await this.limitador.consumir(topesCarrito(sesion, peticion));
    const { sumar, cantidad, ...articulo } = cuerpo;
    return sumar === undefined
      ? this.cotizaciones.fijar(sesion, { ...articulo, cantidad: cantidad ?? 0 })
      : this.cotizaciones.fijar(sesion, { ...articulo, cantidad: sumar }, 'sumar');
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
    const ip = agruparIp(peticion.ip);
    const usados = await this.limitador.consumir([
      { regla: REGLAS_COTIZACION.cotizarSesion, valor: sesion.id },
      { regla: REGLAS_COTIZACION.cotizarIp, valor: ip },
    ]);
    // Con el código, el tope de la sesión basta: quien la pide es el dueño del correo. Sin él,
    // cualquiera que sepa el documento la pide: cuentan el buzón, la conexión y el día.
    let enviarCorreo = true;
    let topeOculto = false;
    let destino;
    try {
      destino = await this.cotizaciones.destinoParaCotizar(sesion);
    } catch (error) {
      await this.limitador.liberar(usados);
      throw error;
    }
    if (destino && !destino.verificado) {
      try {
        usados.push(
          ...(await this.limitador.consumir([
            { regla: REGLAS_COTIZACION.cotizarCorreo, valor: buzonDe(destino.correo) },
            { regla: REGLAS_COTIZACION.cotizarEscritoIp, valor: ip },
            { regla: REGLAS_COTIZACION.cotizarEscritoGlobal, valor: TODAS },
          ])),
        );
      } catch (error) {
        // Un tope del correo lleno: la cotización se guarda y se descarga, sin correo.
        if (!(error instanceof ErrorLimite && TOPES_CORREO.has(error.regla ?? ''))) {
          await this.limitador.liberar(usados);
          throw error;
        }
        enviarCorreo = false;
        // El del buzón no se dice: confirmaría de quién es el correo (docs/03 §30).
        topeOculto = error.regla === REGLAS_COTIZACION.cotizarCorreo.nombre;
      }
    }
    try {
      return await this.cotizaciones.crear(sesion, {
        ...cuerpo,
        enviarCorreo,
        topeOculto,
        correoContado: destino?.correo ?? null,
      });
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
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    await this.limitador.consumir([
      { regla: REGLAS_COTIZACION.pdfSesion, valor: sesion.id },
      { regla: REGLAS_COTIZACION.pdfIp, valor: agruparIp(peticion.ip) },
    ]);
    const { nombre, datos } = await this.cotizaciones.pdf(sesion, id);
    respuesta.header('content-type', 'application/pdf');
    respuesta.header('content-disposition', `attachment; filename="${nombre}"`);
    respuesta.header('cache-control', 'no-store');
    return datos;
  }
}
