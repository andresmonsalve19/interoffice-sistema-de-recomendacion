import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { ErrorApi } from '../comun/error-api.js';
import { AuthAdminService, type NivelAcceso, type SesionAdmin } from './auth-admin.service.js';
import { leerToken } from './galleta.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** La sesión del admin, si la ruta la exige (la pone `GuardiaAdmin`). */
    sesionAdmin?: SesionAdmin;
  }
}

/** Prefijo de las rutas del admin (docs/02 §5). */
export const PREFIJO_ADMIN = '/admin-api';

/** `/admin-api` y todo lo que cuelga de él (no `/admin-apix`). */
export function esRutaDelAdmin(ruta: string): boolean {
  return ruta === PREFIJO_ADMIN || ruta.startsWith(`${PREFIJO_ADMIN}/`);
}

const CLAVE_ACCESO = 'interoffice:acceso-admin';

/** Declara qué sesión exige una ruta. Sin él, toda ruta del admin exige sesión completa. */
export const AccesoAdmin = (nivel: NivelAcceso) => SetMetadata(CLAVE_ACCESO, nivel);

/**
 * Guardia global. Las rutas bajo `/admin-api/` exigen por defecto una sesión con el segundo
 * factor verificado: una ruta nueva queda protegida aunque se olvide declararlo. Solo el login
 * se declara `publico`. Los roles (RBAC) se agregan en la 3.3.
 */
@Injectable()
export class GuardiaAdmin implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AuthAdminService) private readonly auth: AuthAdminService,
  ) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const peticion = contexto.switchToHttp().getRequest<FastifyRequest>();
    const declarado = this.reflector.getAllAndOverride<NivelAcceso | undefined>(CLAVE_ACCESO, [
      contexto.getHandler(),
      contexto.getClass(),
    ]);
    const nivel =
      declarado ?? (esRutaDelAdmin(peticion.routeOptions.url ?? '') ? 'completa' : undefined);
    if (nivel === undefined || nivel === 'publico') return true;

    const token = leerToken(peticion.headers.cookie);
    const sesion = token ? await this.auth.validarSesion(token) : null;
    if (!sesion) throw new ErrorApi(401, 'no_autenticado', 'Inicie sesión.');
    if (nivel === 'completa' && !sesion.mfa) {
      throw new ErrorApi(
        401,
        'segundo_factor_pendiente',
        'Falta el código de la app autenticadora.',
      );
    }
    if (nivel === 'pendiente' && sesion.mfa) {
      throw new ErrorApi(409, 'sesion_ya_verificada', 'La sesión ya está verificada.');
    }
    peticion.sesionAdmin = sesion;
    return true;
  }
}

/** La sesión que validó la guardia. Falla (500) si la ruta no exige sesión: es un error de código. */
export const SesionActual = createParamDecorator(
  (_dato: unknown, contexto: ExecutionContext): SesionAdmin => {
    const sesion = contexto.switchToHttp().getRequest<FastifyRequest>().sesionAdmin;
    if (!sesion) throw new Error('SesionActual en una ruta sin sesión de admin');
    return sesion;
  },
);
