import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { esCambio, origenValido, sitioPermitido } from '../auth-admin/csrf.js';
import { GALLETA_CLIENTE, leerToken } from '../auth-admin/galleta.js';
import { ErrorApi } from '../comun/error-api.js';
import { ENTORNO } from '../configuracion.js';
import type { Entorno } from '../entorno.js';
import { SesionClienteService, type SesionValidada } from './sesion-cliente.service.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** La sesión del cliente, revisada contra la BD (la pone `GuardiaCliente`). */
    sesionCliente?: SesionValidada;
  }
}

/**
 * Guardia de las rutas del cliente que usan su lista (tarea 3.7; se declara con
 * `@UseGuards(GuardiaCliente)`). Exige una sesión viva y coherente con la BD
 * (`sesionValidada`): la lista sale de esa sesión, en el servidor, y nunca de la solicitud. Como
 * la identificación, rechaza toda solicitud de otro sitio y, en los cambios, un `Origin` que
 * no sea el de la web. Sin sesión responde 401 `sin_sesion` y la web pide identificarse.
 */
@Injectable()
export class GuardiaCliente implements CanActivate {
  constructor(
    @Inject(SesionClienteService) private readonly sesiones: SesionClienteService,
    @Inject(ENTORNO) private readonly entorno: Entorno,
  ) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const peticion = contexto.switchToHttp().getRequest<FastifyRequest>();
    if (
      !sitioPermitido(peticion) ||
      (esCambio(peticion.method) && !origenValido(peticion, this.entorno.WEB_ORIGEN))
    ) {
      throw new ErrorApi(403, 'origen_invalido', 'Solicitud rechazada.');
    }
    const sesion = await this.sesiones.sesionValidada(
      leerToken(peticion.headers.cookie, GALLETA_CLIENTE),
    );
    if (!sesion) {
      throw new ErrorApi(401, 'sin_sesion', 'Identifíquese para continuar.');
    }
    if (sesion.autorizacionPendiente) {
      // La web muestra la autorización nueva; sin aceptarla, el asesor no trata más datos.
      throw new ErrorApi(
        403,
        'autorizacion_pendiente',
        'Lea y acepte la autorización de datos para seguir usando el asesor.',
      );
    }
    peticion.sesionCliente = sesion;
    return true;
  }
}

/** La sesión que validó `GuardiaCliente`. Falla (500) si la ruta no la declara: es un error de código. */
export const SesionDelCliente = createParamDecorator(
  (_dato: unknown, contexto: ExecutionContext): SesionValidada => {
    const sesion = contexto.switchToHttp().getRequest<FastifyRequest>().sesionCliente;
    if (!sesion) throw new Error('SesionDelCliente en una ruta sin GuardiaCliente');
    return sesion;
  },
);
