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
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { type Actor, ActorAdmin, Reautenticacion } from '../auth-admin/guardia.js';
import { conAlgunCampo, pipeId, texto, uuid } from '../comun/esquemas.js';
import { camposPaginacion, textoBusqueda } from '../comun/paginacion.js';
import { ValidacionZod } from '../comun/validacion.js';
import { PaquetesService } from './paquetes.service.js';

const productos = z
  .array(uuid())
  .min(2, 'Un paquete tiene al menos dos productos.')
  .max(20)
  .refine((ids) => new Set(ids).size === ids.length, 'Hay productos repetidos.');

const esquemaPaquete = z.strictObject({ nombre: texto(200), productos });
const esquemaEdicion = conAlgunCampo(
  z.strictObject({ nombre: texto(200).optional(), productos: productos.optional() }),
);
const esquemaFiltro = z.strictObject({ ...camposPaginacion, q: textoBusqueda });

/** Paquetes (tarea 3.4, context/12 B23). Sus precios van en `/admin-api/listas/:id/paquetes`. */
@Controller('admin-api/paquetes')
export class PaquetesController {
  constructor(@Inject(PaquetesService) private readonly paquetes: PaquetesService) {}

  @Get()
  listar(@Query(new ValidacionZod(esquemaFiltro)) filtro: z.output<typeof esquemaFiltro>) {
    return this.paquetes.listar(filtro);
  }

  @Get(':id')
  detalle(@Param('id', pipeId) id: string) {
    return this.paquetes.detalle(id);
  }

  @Post()
  crear(
    @Body(new ValidacionZod(esquemaPaquete)) cuerpo: z.output<typeof esquemaPaquete>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.paquetes.crear(cuerpo, actor);
  }

  @Patch(':id')
  editar(
    @Param('id', pipeId) id: string,
    @Body(new ValidacionZod(esquemaEdicion)) cuerpo: z.output<typeof esquemaEdicion>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.paquetes.editar(id, cuerpo, actor);
  }

  /** Se lleva los precios del paquete en todas las listas: pide reautenticación. */
  @Delete(':id')
  @Reautenticacion()
  @HttpCode(204)
  async borrar(@Param('id', pipeId) id: string, @ActorAdmin() actor: Actor) {
    await this.paquetes.borrar(id, actor);
  }
}
