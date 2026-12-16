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
import type { z } from 'zod';
import { type Actor, ActorAdmin, Reautenticacion } from '../auth-admin/guardia.js';
import { pipeId } from '../comun/esquemas.js';
import { ValidacionZod } from '../comun/validacion.js';
import {
  esquemaFiltroMovimientos,
  esquemaFiltroProductos,
  esquemaInventario,
  esquemaProductoEdicion,
  esquemaPreciosProducto,
  esquemaProductoNuevo,
  type FiltroProductos,
  type Inventario,
  type ProductoEdicion,
  type PreciosProducto,
  type ProductoNuevo,
} from './productos.esquemas.js';
import { ProductosService } from './productos.service.js';

/**
 * CRUD de productos e inventario (tarea 3.4, RF-A1 y RF-A5). Desactivar es `PATCH` con
 * `activo: false`; `DELETE` borra de verdad, con reautenticación (context/12 B21).
 */
@Controller('admin-api/productos')
export class ProductosController {
  constructor(@Inject(ProductosService) private readonly productos: ProductosService) {}

  @Get()
  listar(@Query(new ValidacionZod(esquemaFiltroProductos)) filtro: FiltroProductos) {
    return this.productos.listar(filtro);
  }

  @Get(':id')
  detalle(@Param('id', pipeId) id: string) {
    return this.productos.detalle(id);
  }

  @Post()
  crear(
    @Body(new ValidacionZod(esquemaProductoNuevo)) cuerpo: ProductoNuevo,
    @ActorAdmin() actor: Actor,
  ) {
    return this.productos.crear(cuerpo, actor);
  }

  @Patch(':id')
  editar(
    @Param('id', pipeId) id: string,
    @Body(new ValidacionZod(esquemaProductoEdicion)) cuerpo: ProductoEdicion,
    @ActorAdmin() actor: Actor,
  ) {
    return this.productos.editar(id, cuerpo, actor);
  }

  /** Estado y stock; si cambia la cantidad, queda el movimiento con su motivo. */
  @Put(':id/inventario')
  cambiarInventario(
    @Param('id', pipeId) id: string,
    @Body(new ValidacionZod(esquemaInventario)) cuerpo: Inventario,
    @ActorAdmin() actor: Actor,
  ) {
    return this.productos.cambiarInventario(id, cuerpo, actor);
  }

  /** Todas las listas juntas, o ninguna; cada precio queda en la auditoría. */
  @Put(':id/precios')
  fijarPrecios(
    @Param('id', pipeId) id: string,
    @Body(new ValidacionZod(esquemaPreciosProducto)) cuerpo: PreciosProducto,
    @ActorAdmin() actor: Actor,
  ) {
    return this.productos.fijarPrecios(id, cuerpo.precios, actor);
  }

  /** En cuántas cotizaciones y paquetes está: «Eliminar» lo pregunta antes. */
  @Get(':id/usos')
  usos(@Param('id', pipeId) id: string) {
    return this.productos.usos(id);
  }

  @Get(':id/movimientos')
  movimientos(
    @Param('id', pipeId) id: string,
    @Query(new ValidacionZod(esquemaFiltroMovimientos))
    pagina: z.output<typeof esquemaFiltroMovimientos>,
  ) {
    return this.productos.movimientos(id, pagina);
  }

  @Delete(':id')
  @HttpCode(204)
  @Reautenticacion()
  async borrar(@Param('id', pipeId) id: string, @ActorAdmin() actor: Actor) {
    await this.productos.borrar(id, actor);
  }
}
