import { Body, Controller, HttpCode, Inject, Post, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ValidacionZod } from '../comun/validacion.js';
import { contextoDe } from './auth-admin.controller.js';
import { AuthAdminService, type SesionAdmin } from './auth-admin.service.js';
import { MAX_CONTRASENA } from './contrasenas.js';
import { Reautenticacion, SesionActual } from './guardia.js';

/**
 * Mínimo de 12 caracteres: con el TOTP obligatorio basta (NIST SP 800-63B pide 8 con un
 * segundo factor). Se cuentan puntos de código, no unidades UTF-16. Sin reglas de
 * composición: una frase larga es mejor que una contraseña corta con símbolos.
 */
export const MIN_CONTRASENA = 12;

const esquemaContrasena = z.strictObject({
  actual: z.string().min(1).max(MAX_CONTRASENA),
  nueva: z
    .string()
    .max(MAX_CONTRASENA)
    .refine((texto) => [...texto].length >= MIN_CONTRASENA, {
      message: `Debe tener al menos ${MIN_CONTRASENA} caracteres.`,
    }),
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
