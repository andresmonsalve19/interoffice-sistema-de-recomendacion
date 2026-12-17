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
import { type Actor, ActorAdmin, Reautenticacion } from '../auth-admin/guardia.js';
import { pipeId } from '../comun/esquemas.js';
import { ValidacionZod } from '../comun/validacion.js';
import {
  type ClienteEdicion,
  type ClienteNuevo,
  esquemaClienteEdicion,
  esquemaClienteNuevo,
  esquemaFiltroClientes,
  type FiltroClientes,
} from './clientes.esquemas.js';
import { ClientesService } from './clientes.service.js';

/**
 * Clientes (tarea 3.4, RF-A3). Desactivar es `PATCH` con `activo: false`; `DELETE` suprime los
 * datos de verdad, con reautenticación (context/12 B22).
 */
@Controller('admin-api/clientes')
export class ClientesController {
  constructor(@Inject(ClientesService) private readonly clientes: ClientesService) {}

  @Get()
  listar(@Query(new ValidacionZod(esquemaFiltroClientes)) filtro: FiltroClientes) {
    return this.clientes.listar(filtro);
  }

  @Get(':id')
  detalle(@Param('id', pipeId) id: string) {
    return this.clientes.detalle(id);
  }

  @Post()
  crear(
    @Body(new ValidacionZod(esquemaClienteNuevo)) cuerpo: ClienteNuevo,
    @ActorAdmin() actor: Actor,
  ) {
    return this.clientes.crear(cuerpo, actor);
  }

  /** Cambiar la lista, el documento o el correo, o desactivarlo, cierra sus sesiones. */
  @Patch(':id')
  editar(
    @Param('id', pipeId) id: string,
    @Body(new ValidacionZod(esquemaClienteEdicion)) cuerpo: ClienteEdicion,
    @ActorAdmin() actor: Actor,
  ) {
    return this.clientes.editar(id, cuerpo, actor);
  }

  /**
   * Retira el seguimiento comercial a pedido del cliente (Ley 1581, revocación; ADR-045): ya no
   * sale con nombre en el tablero y lo guardado con su nombre queda como cifras. Es una acción
   * que solo reduce el tratamiento: sin reautenticación, con auditoría.
   */
  @Post(':id/retirar-seguimiento')
  @HttpCode(200)
  retirarSeguimiento(@Param('id', pipeId) id: string, @ActorAdmin() actor: Actor) {
    return this.clientes.retirarSeguimiento(id, actor);
  }

  @Delete(':id')
  @HttpCode(204)
  @Reautenticacion()
  async suprimir(@Param('id', pipeId) id: string, @ActorAdmin() actor: Actor) {
    await this.clientes.suprimir(id, actor);
  }
}
