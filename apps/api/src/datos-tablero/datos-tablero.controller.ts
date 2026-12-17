import { Controller, HttpCode, Inject, Post, Req, UseGuards } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { origenValido } from '../auth-admin/csrf.js';
import { ErrorApi } from '../comun/error-api.js';
import { ENTORNO } from '../configuracion.js';
import type { Entorno } from '../entorno.js';
import { agruparIp } from '../identificacion/ip.js';
import { Limitador, type Regla } from '../identificacion/limitador.js';
import { GuardiaCliente, SesionDelCliente } from '../sesion-cliente/guardia-cliente.js';
import type { SesionValidada } from '../sesion-cliente/sesion-cliente.service.js';
import { DatosTableroService } from './datos-tablero.service.js';

const MINUTO = 60_000;

/**
 * Topes de lo que manda la web para el tablero. Una visita es una por pestaña, así que 20 cada
 * 10 minutos alcanzan para una oficina tras una sola IP y achican lo que alguien puede inflar el
 * contador. Silenciosas: pasarse no es un ataque a una cuenta (docs/03 §15), solo deja de contar.
 */
export const REGLAS_DATOS_TABLERO = {
  visitaIp: {
    nombre: 'visita-ip',
    max: 20,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Demasiadas solicitudes desde esta conexión. Espere unos minutos.',
    silenciosa: true,
  },
  contactoSesion: {
    nombre: 'contacto-sesion',
    max: 10,
    ventanaMs: 60 * MINUTO,
    mensaje: 'Demasiadas solicitudes. Espere unos minutos.',
    silenciosa: true,
  },
} as const satisfies Record<string, Regla>;

/**
 * Visitas a la entrada (pública: aún no hay sesión). Solo desde la web: el `Origin` exacto. No
 * guarda nada de quien entra; el límite por IP usa la huella de la conexión que ya usa todo
 * `/api/cliente`, que se borra sola (docs/03 §15).
 */
@Controller('api/cliente/visita')
export class VisitaController {
  constructor(
    @Inject(DatosTableroService) private readonly datos: DatosTableroService,
    @Inject(Limitador) private readonly limitador: Limitador,
    @Inject(ENTORNO) private readonly entorno: Entorno,
  ) {}

  @Post()
  @HttpCode(204)
  async contar(@Req() peticion: FastifyRequest): Promise<void> {
    if (!origenValido(peticion, this.entorno.WEB_ORIGEN)) {
      throw new ErrorApi(403, 'origen_invalido', 'Solicitud rechazada.');
    }
    await this.limitador.consumir([
      { regla: REGLAS_DATOS_TABLERO.visitaIp, valor: agruparIp(peticion.ip) },
    ]);
    await this.datos.visita();
  }
}

/** El clic en «Hablar con un asesor» del cliente con sesión (8.3). */
@Controller('api/cliente/contacto')
@UseGuards(GuardiaCliente)
export class ContactoClicController {
  constructor(
    @Inject(DatosTableroService) private readonly datos: DatosTableroService,
    @Inject(Limitador) private readonly limitador: Limitador,
  ) {}

  @Post()
  @HttpCode(204)
  async clic(@SesionDelCliente() sesion: SesionValidada): Promise<void> {
    await this.limitador.consumir([
      { regla: REGLAS_DATOS_TABLERO.contactoSesion, valor: sesion.id },
    ]);
    await this.datos.contacto(sesion);
  }
}
