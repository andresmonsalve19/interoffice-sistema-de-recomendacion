import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { pipeId } from '../comun/esquemas.js';
import { ValidacionZod } from '../comun/validacion.js';
import { contextoDe } from './auth-admin.controller.js';
import { AuthAdminService, type SesionAdmin } from './auth-admin.service.js';
import { esquemaContrasenaNueva } from './contrasena-segura.js';
import { MAX_CONTRASENA, MIN_CONTRASENA } from './contrasenas.js';
import { Reautenticacion, SesionActual } from './guardia.js';

export { MIN_CONTRASENA };

const esquemaContrasena = z.strictObject({
  actual: z.string().min(1).max(MAX_CONTRASENA),
  nueva: esquemaContrasenaNueva,
});

/**
 * La cuenta propia (tarea 3.3). Las cuentas solo se crean y restablecen desde la consola del
 * servidor (consola.ts): el panel no administra otras cuentas.
 */
@Controller('admin-api/cuenta')
export class CuentaController {
  constructor(@Inject(AuthAdminService) private readonly auth: AuthAdminService) {}

  /** Pide también la contraseña actual. Cierra las demás sesiones; esta sigue abierta. */
  @Post('contrasena')
  @HttpCode(204)
  @Reautenticacion()
  async cambiarContrasena(
    @Body(new ValidacionZod(esquemaContrasena)) cuerpo: z.output<typeof esquemaContrasena>,
    @SesionActual() sesion: SesionAdmin,
    @Req() peticion: FastifyRequest,
  ) {
    await this.auth.cambiarContrasena(sesion, cuerpo.actual, cuerpo.nueva, contextoDe(peticion));
  }

  /** Las sesiones abiertas de la persona (ASVS 7.5.2). */
  @Get('sesiones')
  async sesiones(@SesionActual() sesion: SesionAdmin) {
    return { sesiones: await this.auth.sesionesAbiertas(sesion) };
  }

  /** Cierra otra sesión de la persona; exige reautenticación, que no se gasta. */
  @Post('sesiones/:id/cerrar')
  @HttpCode(204)
  @Reautenticacion()
  async cerrarSesion(
    @Param('id', pipeId) id: string,
    @SesionActual() sesion: SesionAdmin,
    @Req() peticion: FastifyRequest,
  ) {
    await this.auth.cerrarOtraSesion(sesion, id, contextoDe(peticion));
  }

  /** Gasta la reautenticación. Los anteriores dejan de servir; los nuevos se muestran una vez. */
  @Post('codigos-recuperacion')
  @HttpCode(200)
  @Reautenticacion()
  async regenerarCodigos(@SesionActual() sesion: SesionAdmin, @Req() peticion: FastifyRequest) {
    return {
      codigosRecuperacion: await this.auth.regenerarCodigos(sesion, contextoDe(peticion)),
    };
  }
}
