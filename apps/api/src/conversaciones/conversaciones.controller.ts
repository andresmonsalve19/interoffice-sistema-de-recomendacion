import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { type Actor, ActorAdmin } from '../auth-admin/guardia.js';
import { pipeId } from '../comun/esquemas.js';
import { ValidacionZod } from '../comun/validacion.js';
import {
  esquemaFiltroConversaciones,
  esquemaFiltroCotizaciones,
  esquemaFiltroRetroalimentacion,
  type FiltroConversaciones,
  type FiltroCotizaciones,
  type FiltroRetroalimentacion,
} from './conversaciones.esquemas.js';
import { ConversacionesService } from './conversaciones.service.js';

/** Conversaciones de los clientes con la IA (tarea 4.6, RF-A9). Solo lectura. */
@Controller('admin-api/conversaciones')
export class ConversacionesController {
  constructor(@Inject(ConversacionesService) private readonly servicio: ConversacionesService) {}

  @Get()
  listar(@Query(new ValidacionZod(esquemaFiltroConversaciones)) filtro: FiltroConversaciones) {
    return this.servicio.listarConversaciones(filtro);
  }

  /** Abrirla queda en la auditoría: el texto puede traer datos personales. */
  @Get(':id')
  detalle(@Param('id', pipeId) id: string, @ActorAdmin() actor: Actor) {
    return this.servicio.conversacion(id, actor);
  }
}

@Controller('admin-api/cotizaciones')
export class CotizacionesController {
  constructor(@Inject(ConversacionesService) private readonly servicio: ConversacionesService) {}

  @Get()
  listar(@Query(new ValidacionZod(esquemaFiltroCotizaciones)) filtro: FiltroCotizaciones) {
    return this.servicio.listarCotizaciones(filtro);
  }

  /** Abrirla queda en la auditoría: trae los correos a los que se envió. */
  @Get(':id')
  detalle(@Param('id', pipeId) id: string, @ActorAdmin() actor: Actor) {
    return this.servicio.cotizacion(id, actor);
  }
}

@Controller('admin-api/retroalimentacion')
export class RetroalimentacionController {
  constructor(@Inject(ConversacionesService) private readonly servicio: ConversacionesService) {}

  /** Cada página queda en la auditoría: los comentarios los escribe el cliente. */
  @Get()
  listar(
    @Query(new ValidacionZod(esquemaFiltroRetroalimentacion)) filtro: FiltroRetroalimentacion,
    @ActorAdmin() actor: Actor,
  ) {
    return this.servicio.listarRetroalimentacion(filtro, actor);
  }
}
