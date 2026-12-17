import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { pipeId, texto } from '../comun/esquemas.js';
import { ValidacionZod } from '../comun/validacion.js';
import { contextoDe, esquemaRecuperacion, esquemaTotp } from './auth-admin.controller.js';
import { AuthAdminService, type SesionAdmin } from './auth-admin.service.js';
import { esquemaContrasenaNueva } from './contrasena-segura.js';
import { MAX_CONTRASENA } from './contrasenas.js';
import { CuentaService } from './cuenta.service.js';
import { Reautenticacion, SesionActual } from './guardia.js';

/** Largo máximo del nombre de una cuenta del panel. */
export const MAX_NOMBRE_ADMIN = 120;

const esquemaDatos = z.strictObject({
  nombre: texto(MAX_NOMBRE_ADMIN).pipe(z.string().min(1, 'Escriba su nombre.')),
  correo: z.string().trim().toLowerCase().pipe(z.email().max(254)),
});

/** Sin la app: la contraseña y un código de recuperación, que se gasta. */
const esquemaSinApp = z.strictObject({
  contrasena: z.string().min(1).max(MAX_CONTRASENA),
  codigo: esquemaRecuperacion.shape.codigo,
});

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
  constructor(
    @Inject(AuthAdminService) private readonly auth: AuthAdminService,
    @Inject(CuentaService) private readonly cuenta: CuentaService,
  ) {}

  /** Lo que muestra «Mi cuenta». */
  @Get()
  leer(@SesionActual() sesion: SesionAdmin) {
    return this.cuenta.leer(sesion);
  }

  /** Nombre de una vez; un correo nuevo queda pendiente hasta su código. */
  @Put('datos')
  @Reautenticacion()
  guardarDatos(
    @Body(new ValidacionZod(esquemaDatos)) cuerpo: z.output<typeof esquemaDatos>,
    @SesionActual() sesion: SesionAdmin,
    @Req() peticion: FastifyRequest,
  ) {
    return this.cuenta.guardarDatos(sesion, cuerpo, contextoDe(peticion));
  }

  /** El código que llegó al correo nuevo. */
  @Post('correo/confirmar')
  @HttpCode(200)
  confirmarCorreo(
    @Body(new ValidacionZod(esquemaTotp)) cuerpo: z.output<typeof esquemaTotp>,
    @SesionActual() sesion: SesionAdmin,
    @Req() peticion: FastifyRequest,
  ) {
    return this.cuenta.confirmarCorreo(sesion, cuerpo.codigo, contextoDe(peticion));
  }

  @Post('correo/cancelar')
  @HttpCode(200)
  cancelarCorreo(@SesionActual() sesion: SesionAdmin, @Req() peticion: FastifyRequest) {
    return this.cuenta.cancelarCorreo(sesion, contextoDe(peticion));
  }

  /** Paso 1 del cambio de app, con la identidad confirmada por la reautenticación. */
  @Post('app/nueva')
  @HttpCode(200)
  @Reautenticacion()
  nuevaApp(@SesionActual() sesion: SesionAdmin, @Req() peticion: FastifyRequest) {
    return this.cuenta.nuevaApp(sesion, contextoDe(peticion), { metodo: 'reautenticacion' });
  }

  /** Paso 1 sin la app (la perdió): contraseña y código de recuperación (decisión del usuario). */
  @Post('app/nueva-sin-app')
  @HttpCode(200)
  async nuevaAppSinApp(
    @Body(new ValidacionZod(esquemaSinApp)) cuerpo: z.output<typeof esquemaSinApp>,
    @SesionActual() sesion: SesionAdmin,
    @Req() peticion: FastifyRequest,
  ) {
    const contexto = contextoDe(peticion);
    const restantes = await this.auth.confirmarSinApp(
      sesion,
      cuerpo.contrasena,
      cuerpo.codigo,
      contexto,
    );
    return {
      ...(await this.cuenta.nuevaApp(sesion, contexto, {
        metodo: 'codigo_recuperacion',
        codigosRestantes: restantes,
      })),
      codigosRestantes: restantes,
    };
  }

  /** Paso 2: el código de la app nueva la activa. */
  @Post('app/activar')
  @HttpCode(200)
  activarApp(
    @Body(new ValidacionZod(esquemaTotp)) cuerpo: z.output<typeof esquemaTotp>,
    @SesionActual() sesion: SesionAdmin,
    @Req() peticion: FastifyRequest,
  ) {
    return this.cuenta.activarApp(sesion, cuerpo.codigo, contextoDe(peticion));
  }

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
