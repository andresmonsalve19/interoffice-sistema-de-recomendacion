import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { conTiempoMinimo } from '../comun/tiempo-minimo.js';
import { ValidacionZod } from '../comun/validacion.js';
import { AuthAdminService, type Contexto, type SesionAdmin } from './auth-admin.service.js';
import { normalizarCodigoRecuperacion } from './codigos.js';
import { esquemaContrasenaNueva } from './contrasena-segura.js';
import { MAX_CONTRASENA } from './contrasenas.js';
import { tokenCsrf } from './csrf.js';
import { galletaBorrada, galletaDeSesion, leerToken } from './galleta.js';
import { AccesoAdmin, SesionActual } from './guardia.js';
import { TIEMPO_MINIMO_LOGIN } from './limites.js';

const esquemaLogin = z.strictObject({
  correo: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  contrasena: z.string().min(1).max(MAX_CONTRASENA),
  /** El token del widget de Turnstile del panel (hasta 2048 caracteres, según Cloudflare). */
  turnstile: z.string().min(1).max(2048),
});

export const esquemaTotp = z.strictObject({
  codigo: z.string().regex(/^\d{6}$/, 'Debe tener 6 dígitos.'),
});

/** Al activar el TOTP se cambia la contraseña que entregó la consola (ASVS 6.4.1). */
const esquemaActivar = esquemaTotp.extend({ nueva: esquemaContrasenaNueva });

export const esquemaRecuperacion = z.strictObject({
  codigo: z
    .string()
    .max(40)
    .transform((codigo, ctx) => {
      const normalizado = normalizarCodigoRecuperacion(codigo);
      if (normalizado === null) {
        ctx.addIssue({
          code: 'custom',
          message: 'No tiene la forma de un código de recuperación.',
        });
        return z.NEVER;
      }
      return normalizado;
    }),
});

const esquemaReautenticar = z.strictObject({
  contrasena: z.string().min(1).max(MAX_CONTRASENA),
  codigo: esquemaTotp.shape.codigo,
});

/** Lo que se guarda de quien inicia sesión (docs/03 §2: IP y user-agent registrados). */
export function contextoDe(peticion: FastifyRequest): Contexto {
  const correoAccess = peticion.identidadAccess?.correo;
  return {
    ip: peticion.ip,
    userAgent: (peticion.headers['user-agent'] ?? '').slice(0, 300),
    ...(correoAccess === undefined ? {} : { correoAccess }),
  };
}

/**
 * Pone la cookie de la sesión nueva y devuelve su token CSRF, que el panel manda en la
 * cabecera `X-CSRF-Token` de cada cambio (csrf.ts).
 */
function emitir(respuesta: FastifyReply, sesion: { token: string; segundos: number }) {
  respuesta.header('set-cookie', galletaDeSesion(sesion.token, sesion.segundos));
  return tokenCsrf(sesion.token);
}

/**
 * Autenticación del admin (tarea 3.2): contraseña, segundo factor TOTP obligatorio, códigos
 * de recuperación y sesiones en el servidor. El token solo viaja en la cookie `__Host-`.
 */
@Controller('admin-api/auth')
export class AuthAdminController {
  constructor(
    @Inject(AuthAdminService) private readonly auth: AuthAdminService,
    @Inject(TIEMPO_MINIMO_LOGIN) private readonly tiempoMinimo: number,
  ) {}

  /** Con un tiempo mínimo de respuesta: que la demora no delate si el correo existe. */
  @Post('login')
  @HttpCode(200)
  @AccesoAdmin('publico')
  async login(
    @Body(new ValidacionZod(esquemaLogin)) cuerpo: z.output<typeof esquemaLogin>,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const resultado = await conTiempoMinimo(this.tiempoMinimo, () =>
      this.auth.login(cuerpo.correo, cuerpo.contrasena, cuerpo.turnstile, contextoDe(peticion)),
    );
    return { siguientePaso: resultado.siguientePaso, csrf: emitir(respuesta, resultado) };
  }

  @Post('totp')
  @HttpCode(200)
  @AccesoAdmin('pendiente')
  async totp(
    @Body(new ValidacionZod(esquemaTotp)) cuerpo: z.output<typeof esquemaTotp>,
    @SesionActual() sesion: SesionAdmin,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const resultado = await this.auth.verificarTotp(sesion, cuerpo.codigo, contextoDe(peticion));
    return { nombre: resultado.nombre, csrf: emitir(respuesta, resultado) };
  }

  @Post('recuperacion')
  @HttpCode(200)
  @AccesoAdmin('pendiente')
  async recuperacion(
    @Body(new ValidacionZod(esquemaRecuperacion)) cuerpo: z.output<typeof esquemaRecuperacion>,
    @SesionActual() sesion: SesionAdmin,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const resultado = await this.auth.usarCodigoRecuperacion(
      sesion,
      cuerpo.codigo,
      contextoDe(peticion),
    );
    return {
      nombre: resultado.nombre,
      csrf: emitir(respuesta, resultado),
      codigosRestantes: resultado.codigosRestantes,
    };
  }

  @Post('totp/enrolar')
  @HttpCode(200)
  @AccesoAdmin('pendiente')
  enrolar(@SesionActual() sesion: SesionAdmin, @Req() peticion: FastifyRequest) {
    return this.auth.enrolarTotp(sesion, contextoDe(peticion));
  }

  @Post('totp/activar')
  @HttpCode(200)
  @AccesoAdmin('pendiente')
  async activar(
    @Body(new ValidacionZod(esquemaActivar)) cuerpo: z.output<typeof esquemaActivar>,
    @SesionActual() sesion: SesionAdmin,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const resultado = await this.auth.activarTotp(
      sesion,
      cuerpo.codigo,
      cuerpo.nueva,
      contextoDe(peticion),
    );
    return {
      nombre: resultado.nombre,
      csrf: emitir(respuesta, resultado),
      codigosRecuperacion: resultado.codigosRecuperacion,
    };
  }

  /**
   * Para el panel al cargar: quién es, el token CSRF, si hay una reautenticación vigente y
   * cuándo vence la sesión por el tope de 8 h (el panel avisa antes, WCAG 2.2.1). Como toda ruta
   * con sesión, renueva la inactividad: el «Seguir en el panel» del aviso la usa.
   */
  @Get('sesion')
  sesion(@SesionActual() sesion: SesionAdmin, @Req() peticion: FastifyRequest) {
    // La guardia ya validó la cookie: el token está.
    const token = leerToken(peticion.headers.cookie) ?? '';
    return {
      nombre: sesion.nombre,
      correo: sesion.correo,
      csrf: tokenCsrf(token),
      reautenticacionHasta: this.auth.reautenticacionHasta(sesion)?.toISOString() ?? null,
      venceAt: sesion.expiraAt.toISOString(),
      // Configuración puede bajar los 30 min: el panel avisa con el valor que rige.
      inactividadMs: this.auth.inactividadMs(),
    };
  }

  /**
   * Contraseña + TOTP: abre 5 min para acciones sensibles (docs/03 §2). Rota la sesión: llegan
   * otra cookie y otro token CSRF.
   */
  @Post('reautenticar')
  @HttpCode(200)
  async reautenticar(
    @Body(new ValidacionZod(esquemaReautenticar)) cuerpo: z.output<typeof esquemaReautenticar>,
    @SesionActual() sesion: SesionAdmin,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const resultado = await this.auth.reautenticar(
      sesion,
      cuerpo.contrasena,
      cuerpo.codigo,
      contextoDe(peticion),
    );
    return {
      csrf: emitir(respuesta, resultado),
      reautenticacionHasta: resultado.vigenteHasta.toISOString(),
    };
  }

  /**
   * Público a propósito: con una sesión vencida o inválida también borra la cookie. Si la
   * sesión sirve (pendiente o completa), la revoca y lo audita.
   */
  @Post('logout')
  @HttpCode(204)
  @AccesoAdmin('publico')
  async logout(
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const token = leerToken(peticion.headers.cookie);
    const sesion = token ? await this.auth.validarSesion(token) : null;
    if (sesion) await this.auth.cerrarSesion(sesion, contextoDe(peticion));
    respuesta.header('set-cookie', galletaBorrada());
  }

  @Post('logout-todas')
  @HttpCode(204)
  async logoutTodas(
    @SesionActual() sesion: SesionAdmin,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    await this.auth.cerrarTodas(sesion, contextoDe(peticion));
    respuesta.header('set-cookie', galletaBorrada());
  }
}
