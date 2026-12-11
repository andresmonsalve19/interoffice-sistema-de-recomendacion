import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import { type Actor, ActorAdmin } from '../auth-admin/guardia.js';
import { conAlgunCampo, pipeId, texto } from '../comun/esquemas.js';
import { ValidacionZod } from '../comun/validacion.js';
import { CategoriasService } from './categorias.service.js';

const orden = z.number().int().min(0).max(10_000);

export const esquemaCategoria = z.strictObject({ nombre: texto(100), orden });
const esquemaEdicion = conAlgunCampo(
  z.strictObject({ nombre: texto(100).optional(), orden: orden.optional() }),
);

/** CRUD de categorías (tarea 3.4). Toda ruta exige la sesión completa (guardia global). */
@Controller('admin-api/categorias')
export class CategoriasController {
  constructor(@Inject(CategoriasService) private readonly categorias: CategoriasService) {}

  @Get()
  async listar() {
    return { filas: await this.categorias.listar() };
  }

  @Post()
  crear(
    @Body(new ValidacionZod(esquemaCategoria)) cuerpo: z.output<typeof esquemaCategoria>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.categorias.crear(cuerpo, actor);
  }

  @Patch(':id')
  editar(
    @Param('id', pipeId) id: string,
    @Body(new ValidacionZod(esquemaEdicion)) cuerpo: z.output<typeof esquemaEdicion>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.categorias.editar(id, cuerpo, actor);
  }

  @Delete(':id')
  @HttpCode(204)
  async borrar(@Param('id', pipeId) id: string, @ActorAdmin() actor: Actor) {
    await this.categorias.borrar(id, actor);
  }
}
