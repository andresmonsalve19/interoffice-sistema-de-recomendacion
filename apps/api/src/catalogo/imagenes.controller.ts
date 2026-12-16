import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { type Actor, ActorAdmin } from '../auth-admin/guardia.js';
import { ErrorApi } from '../comun/error-api.js';
import { conAlgunCampo, pipeId, texto, uuid } from '../comun/esquemas.js';
import { ValidacionZod } from '../comun/validacion.js';
import { ImagenesService } from './imagenes.service.js';

/** Ruta que acepta una imagen como cuerpo (app.ts registra el lector solo para ella). */
export const RUTA_SUBIDA_IMAGEN = '/admin-api/productos/:productoId/imagenes';

/** `?reemplaza=<id>`: «Cambiar la imagen» pone la nueva en el lugar de esa. */
const esquemaSubida = z.strictObject({ reemplaza: uuid().optional() });

const esquemaEdicion = conAlgunCampo(
  z.strictObject({
    alt: texto(200).optional(),
    orden: z.number().int().min(0).max(1000).optional(),
  }),
);

/**
 * Imágenes de un producto (tarea 3.4). La subida manda la imagen tal cual como cuerpo, con
 * `Content-Type: image/jpeg`, `image/png` o `image/webp` (máx. 5 MB); se recodifica a WebP.
 */
@Controller('admin-api/productos/:productoId/imagenes')
export class ImagenesController {
  constructor(@Inject(ImagenesService) private readonly imagenes: ImagenesService) {}

  @Post()
  subir(
    @Param('productoId', pipeId) productoId: string,
    @Query(new ValidacionZod(esquemaSubida)) consulta: z.output<typeof esquemaSubida>,
    @Body() datos: unknown,
    @ActorAdmin() actor: Actor,
  ) {
    if (!Buffer.isBuffer(datos)) {
      throw new ErrorApi(415, 'tipo_no_admitido', 'Envíe la imagen como JPG, PNG o WebP.');
    }
    return this.imagenes.subir(productoId, datos, actor, consulta.reemplaza);
  }

  /** «Hacer principal»: pasa a la primera posición; las demás conservan su orden detrás. */
  @Post(':imagenId/principal')
  @HttpCode(200)
  hacerPrincipal(
    @Param('productoId', pipeId) productoId: string,
    @Param('imagenId', pipeId) imagenId: string,
    @ActorAdmin() actor: Actor,
  ) {
    return this.imagenes.hacerPrincipal(productoId, imagenId, actor);
  }

  @Patch(':imagenId')
  editar(
    @Param('productoId', pipeId) productoId: string,
    @Param('imagenId', pipeId) imagenId: string,
    @Body(new ValidacionZod(esquemaEdicion)) cuerpo: z.output<typeof esquemaEdicion>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.imagenes.editar(productoId, imagenId, cuerpo, actor);
  }

  @Delete(':imagenId')
  @HttpCode(204)
  async borrar(
    @Param('productoId', pipeId) productoId: string,
    @Param('imagenId', pipeId) imagenId: string,
    @ActorAdmin() actor: Actor,
  ) {
    await this.imagenes.borrar(productoId, imagenId, actor);
  }
}
