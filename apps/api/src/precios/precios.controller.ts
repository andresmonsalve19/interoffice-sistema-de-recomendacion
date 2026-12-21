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
  Put,
  Query,
} from '@nestjs/common';
import { PRECIO_MAXIMO } from '@interoffice/shared';
import { z } from 'zod';
import { type Actor, ActorAdmin, Reautenticacion } from '../auth-admin/guardia.js';
import { conAlgunCampo, pipeId, texto, textoOpcional } from '../comun/esquemas.js';
import { camposPaginacion, textoBusqueda } from '../comun/paginacion.js';
import { ValidacionZod } from '../comun/validacion.js';
import { ListasService, MAX_NUMERO_LISTA } from './listas.service.js';
import { PreciosService } from './precios.service.js';

const esquemaListaNueva = z.strictObject({
  /** Sin número, el siguiente al mayor (así la crea el panel, ADR-051). */
  numero: z.number().int().min(1).max(MAX_NUMERO_LISTA).optional(),
  nombre: texto(100),
  descripcion: textoOpcional(300).default(null),
  /** Texto de la fuente, p. ej. "ABRIL 2026". */
  vigencia: textoOpcional(50).default(null),
});
const esquemaListaEdicion = conAlgunCampo(
  z.strictObject({
    nombre: texto(100).optional(),
    descripcion: textoOpcional(300).optional(),
    vigencia: textoOpcional(50).optional(),
  }),
);
const esquemaPrecio = z.strictObject({
  /** COP sin IVA. */
  precio: z.number().int().min(1).max(PRECIO_MAXIMO),
});
const esquemaFiltroPrecios = z.strictObject({
  ...camposPaginacion,
  q: textoBusqueda,
  de: z.enum(['producto', 'paquete']).optional(),
});

/** Listas de precios y sus precios (tarea 3.4, RF-A2). */
@Controller('admin-api/listas')
export class ListasController {
  constructor(
    @Inject(ListasService) private readonly listas: ListasService,
    @Inject(PreciosService) private readonly precios: PreciosService,
  ) {}

  @Get()
  async listar() {
    return { filas: await this.listas.listar() };
  }

  @Get(':id')
  detalle(@Param('id', pipeId) id: string) {
    return this.listas.detalle(id);
  }

  @Post()
  crear(
    @Body(new ValidacionZod(esquemaListaNueva)) cuerpo: z.output<typeof esquemaListaNueva>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.listas.crear(cuerpo, actor);
  }

  @Patch(':id')
  editar(
    @Param('id', pipeId) id: string,
    @Body(new ValidacionZod(esquemaListaEdicion)) cuerpo: z.output<typeof esquemaListaEdicion>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.listas.editar(id, cuerpo, actor);
  }

  @Delete(':id')
  @HttpCode(204)
  @Reautenticacion()
  async borrar(@Param('id', pipeId) id: string, @ActorAdmin() actor: Actor) {
    await this.listas.borrar(id, actor);
  }

  @Get(':id/precios')
  listarPrecios(
    @Param('id', pipeId) id: string,
    @Query(new ValidacionZod(esquemaFiltroPrecios)) filtro: z.output<typeof esquemaFiltroPrecios>,
  ) {
    return this.precios.listar(id, filtro);
  }

  @Put(':id/productos/:productoId')
  fijarPrecioProducto(
    @Param('id', pipeId) id: string,
    @Param('productoId', pipeId) productoId: string,
    @Body(new ValidacionZod(esquemaPrecio)) cuerpo: z.output<typeof esquemaPrecio>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.precios.fijar(id, { tipo: 'producto', id: productoId }, cuerpo.precio, actor);
  }

  @Delete(':id/productos/:productoId')
  @HttpCode(204)
  async quitarPrecioProducto(
    @Param('id', pipeId) id: string,
    @Param('productoId', pipeId) productoId: string,
    @ActorAdmin() actor: Actor,
  ) {
    await this.precios.quitar(id, { tipo: 'producto', id: productoId }, actor);
  }

  @Put(':id/paquetes/:paqueteId')
  fijarPrecioPaquete(
    @Param('id', pipeId) id: string,
    @Param('paqueteId', pipeId) paqueteId: string,
    @Body(new ValidacionZod(esquemaPrecio)) cuerpo: z.output<typeof esquemaPrecio>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.precios.fijar(id, { tipo: 'paquete', id: paqueteId }, cuerpo.precio, actor);
  }

  @Delete(':id/paquetes/:paqueteId')
  @HttpCode(204)
  async quitarPrecioPaquete(
    @Param('id', pipeId) id: string,
    @Param('paqueteId', pipeId) paqueteId: string,
    @ActorAdmin() actor: Actor,
  ) {
    await this.precios.quitar(id, { tipo: 'paquete', id: paqueteId }, actor);
  }
}
