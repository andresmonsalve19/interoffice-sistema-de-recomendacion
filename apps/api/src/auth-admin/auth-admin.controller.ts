import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ValidacionZod } from '../comun/validacion.js';
import { AuthAdminService, type Contexto, type SesionAdmin } from './auth-admin.service.js';
import { normalizarCodigoRecuperacion } from './codigos.js';
import { MAX_CONTRASENA } from './contrasenas.js';
import { galletaBorrada, galletaDeSesion, leerToken } from './galleta.js';
import { AccesoAdmin, SesionActual } from './guardia.js';

const esquemaLogin = z.strictObject({
  correo: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  contrasena: z.string().min(1).max(MAX_CONTRASENA),
});

const esquemaTotp = z.strictObject({
  codigo: z.string().regex(/^\d{6}$/, 'Debe tener 6 dígitos.'),
});

const esquemaRecuperacion = z.strictObject({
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

/** Lo que se guarda de quien inicia sesión (docs/03 §2: IP y user-agent registrados). */
function contextoDe(peticion: FastifyRequest): Contexto {
  return { ip: peticion.ip, userAgent: (peticion.headers['user-agent'] ?? '').slice(0, 300) };
}

/**
 * Autenticación del admin (tarea 3.2): contraseña, segundo factor TOTP obligatorio, códigos
 * de recuperación y sesiones en el servidor. El token solo viaja en la cookie `__Host-`.
 */
@Controller('admin-api/auth')
export class AuthAdminController {
  constructor(@Inject(AuthAdminService) private readonly auth: AuthAdminService) {}

  @Post('login')
  @HttpCode(200)
  @AccesoAdmin('publico')
  async login(
    @Body(new ValidacionZod(esquemaLogin)) cuerpo: z.output<typeof esquemaLogin>,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const resultado = await this.auth.login(cuerpo.correo, cuerpo.contrasena, contextoDe(peticion));
    respuesta.header('set-cookie', galletaDeSesion(resultado.token, resultado.segundos));
    return { siguientePaso: resultado.siguientePaso };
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
    respuesta.header('set-cookie', galletaDeSesion(resultado.token, resultado.segundos));
    return { nombre: resultado.nombre, rol: resultado.rol };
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
    respuesta.header('set-cookie', galletaDeSesion(resultado.token, resultado.segundos));
    return {
      nombre: resultado.nombre,
      rol: resultado.rol,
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
    @Body(new ValidacionZod(esquemaTotp)) cuerpo: z.output<typeof esquemaTotp>,
    @SesionActual() sesion: SesionAdmin,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const resultado = await this.auth.activarTotp(sesion, cuerpo.codigo, contextoDe(peticion));
    respuesta.header('set-cookie', galletaDeSesion(resultado.token, resultado.segundos));
    return {
      nombre: resultado.nombre,
      rol: resultado.rol,
      codigosRecuperacion: resultado.codigosRecuperacion,
    };
  }

  @Get('sesion')
  sesion(@SesionActual() sesion: SesionAdmin) {
    return { nombre: sesion.nombre, rol: sesion.rol };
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
