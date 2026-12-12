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
import { ENTORNO } from '../configuracion.js';
import type { Entorno } from '../entorno.js';
import {
  AuthAdminService,
  type NivelAcceso,
  reautenticacionRequerida,
  type SesionAdmin,
} from './auth-admin.service.js';
import { CABECERA_CSRF, csrfValido, esCambio, origenValido, sitioPermitido } from './csrf.js';
import { leerToken } from './galleta.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** La sesión del admin, si la ruta la exige (la pone `GuardiaAdmin`). */
    sesionAdmin?: SesionAdmin;
    /**
     * ¿La sesión tiene una reautenticación vigente? Para las rutas que la piden solo en algunos
     * casos (p. ej. aplicar una importación en modo reemplazo). La pone `GuardiaAdmin`.
     */
    reautenticacionVigente?: boolean;
  }
}

/** Prefijo de las rutas del admin (docs/02 §5). */
export const PREFIJO_ADMIN = '/admin-api';

/** `/admin-api` y todo lo que cuelga de él (no `/admin-apix`). */
export function esRutaDelAdmin(ruta: string): boolean {
  return ruta === PREFIJO_ADMIN || ruta.startsWith(`${PREFIJO_ADMIN}/`);
}

const CLAVE_ACCESO = 'interoffice:acceso-admin';
const CLAVE_REAUTENTICACION = 'interoffice:reautenticacion-admin';
const CLAVE_SIN_ACTIVIDAD = 'interoffice:sin-actividad-admin';

/** Declara qué sesión exige una ruta. Sin él, toda ruta del admin exige sesión completa. */
export const AccesoAdmin = (nivel: NivelAcceso) => SetMetadata(CLAVE_ACCESO, nivel);

/**
 * Acción sensible (docs/03 §2): además de la sesión completa exige haber confirmado contraseña
 * y TOTP en los últimos 5 minutos (`POST /admin-api/auth/reautenticar`).
 */
export const Reautenticacion = () => SetMetadata(CLAVE_REAUTENTICACION, true);

/**
 * La ruta revisa la sesión sin contarla como actividad: abrir (o reabrir) el flujo del tablero
 * de gasto (4.5) no evita que la sesión venza por los 30 minutos de inactividad.
 */
export const SinActividad = () => SetMetadata(CLAVE_SIN_ACTIVIDAD, true);

/**
 * Guardia global. Las rutas bajo `/admin-api/` exigen por defecto una sesión con el segundo
 * factor verificado: una ruta nueva queda protegida aunque se olvide declararlo. Solo el login
 * y el logout se declaran `publico`. Todo cambio exige además el origen del panel y, con
 * sesión, el token CSRF (csrf.ts). Hay un solo rol: no se revisan permisos por rol (3.3).
 */
@Injectable()
export class GuardiaAdmin implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AuthAdminService) private readonly auth: AuthAdminService,
    @Inject(ENTORNO) private readonly entorno: Entorno,
  ) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const peticion = contexto.switchToHttp().getRequest<FastifyRequest>();
    const objetivos = [contexto.getHandler(), contexto.getClass()];
    const declarado = this.reflector.getAllAndOverride<NivelAcceso | undefined>(
      CLAVE_ACCESO,
      objetivos,
    );
    const delAdmin = esRutaDelAdmin(peticion.routeOptions.url ?? '');
    const nivel = declarado ?? (delAdmin ? 'completa' : undefined);
    if (nivel === undefined) return true;

    const tocar = !this.reflector.getAllAndOverride<boolean | undefined>(
      CLAVE_SIN_ACTIVIDAD,
      objetivos,
    );
    const sesion = await verificarAcceso(peticion, nivel, this.auth, this.entorno.ADMIN_ORIGEN, {
      tocar,
    });
    if (!sesion) return true;
    if (
      this.reflector.getAllAndOverride<boolean | undefined>(CLAVE_REAUTENTICACION, objetivos) &&
      !this.auth.reautenticacionVigente(sesion)
    ) {
      throw reautenticacionRequerida();
    }
    peticion.sesionAdmin = sesion;
    peticion.reautenticacionVigente = this.auth.reautenticacionVigente(sesion);
    return true;
  }
}

/**
 * Las reglas de acceso de la guardia, sin la reautenticación: origen, sesión del nivel pedido
 * y token CSRF en los cambios. Devuelve null en una ruta `publico`; si algo falta, lanza el
 * error. app.ts la usa también antes de leer una imagen (3.4).
 */
export async function verificarAcceso(
  peticion: FastifyRequest,
  nivel: NivelAcceso,
  auth: Pick<AuthAdminService, 'validarSesion'>,
  adminOrigen: string,
  { tocar = true }: { tocar?: boolean } = {},
): Promise<SesionAdmin | null> {
  // Ninguna solicitud de otro sitio, ni siquiera una lectura (<img src>, XS-Leaks): con
  // SameSite=Strict la cookie viaja entre subdominios del mismo sitio (auditoría de la 3.3).
  if (!sitioPermitido(peticion)) {
    throw new ErrorApi(403, 'origen_invalido', 'Solicitud rechazada.');
  }
  const cambio = esCambio(peticion.method);
  if (cambio && !origenValido(peticion, adminOrigen)) {
    throw new ErrorApi(403, 'origen_invalido', 'Solicitud rechazada.');
  }
  if (nivel === 'publico') return null;

  const token = leerToken(peticion.headers.cookie);
  const sesion = token ? await auth.validarSesion(token, { tocar }) : null;
  if (!token || !sesion) throw new ErrorApi(401, 'no_autenticado', 'Inicie sesión.');
  if (nivel === 'completa' && !sesion.mfa) {
    throw new ErrorApi(401, 'segundo_factor_pendiente', 'Falta el código de la app autenticadora.');
  }
  if (nivel === 'pendiente' && sesion.mfa) {
    throw new ErrorApi(409, 'sesion_ya_verificada', 'La sesión ya está verificada.');
  }
  if (cambio && !csrfValido(token, peticion.headers[CABECERA_CSRF])) {
    throw new ErrorApi(403, 'csrf_invalido', 'Recargue la página e intente de nuevo.');
  }
  return sesion;
}

/** Quién hace un cambio del admin, para la auditoría. */
export interface Actor {
  actorId: string;
  ip: string;
}

/** El admin de la sesión y su IP. Falla (500) si la ruta no exige sesión, como `SesionActual`. */
export const ActorAdmin = createParamDecorator(
  (_dato: unknown, contexto: ExecutionContext): Actor => {
    const peticion = contexto.switchToHttp().getRequest<FastifyRequest>();
    if (!peticion.sesionAdmin) throw new Error('ActorAdmin en una ruta sin sesión de admin');
    return { actorId: peticion.sesionAdmin.adminId, ip: peticion.ip };
  },
);

/** La sesión que validó la guardia. Falla (500) si la ruta no exige sesión: es un error de código. */
export const SesionActual = createParamDecorator(
  (_dato: unknown, contexto: ExecutionContext): SesionAdmin => {
    const sesion = contexto.switchToHttp().getRequest<FastifyRequest>().sesionAdmin;
    if (!sesion) throw new Error('SesionActual en una ruta sin sesión de admin');
    return sesion;
  },
);

/**
 * Exige una reautenticación vigente dentro de la ruta, cuando depende de los datos (la ruta no
 * puede declarar `@Reautenticacion()` para todos los casos). Falla (500) si la ruta no exige sesión.
 */
export const ExigirReautenticacion = createParamDecorator(
  (_dato: unknown, contexto: ExecutionContext): (() => void) => {
    const peticion = contexto.switchToHttp().getRequest<FastifyRequest>();
    if (!peticion.sesionAdmin) throw new Error('ExigirReautenticacion en una ruta sin sesión');
    const vigente = peticion.reautenticacionVigente === true;
    return () => {
      if (!vigente) throw reautenticacionRequerida();
    };
  },
);
