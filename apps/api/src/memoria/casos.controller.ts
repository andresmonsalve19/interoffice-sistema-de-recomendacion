import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { EstadoCaso } from '@interoffice/db';
import { z } from 'zod';
import { type Actor, ActorAdmin, Reautenticacion } from '../auth-admin/guardia.js';
import { pipeId } from '../comun/esquemas.js';
import { ValidacionZod } from '../comun/validacion.js';
import { CasosService, LIMITES_CASOS } from './casos.service.js';

const esquemaFiltroCasos = z.strictObject({
  estado: z.enum(EstadoCaso).optional(),
  // «Se borran pronto»: los activos que el worker borra en los próximos días (ADR-037).
  pronto: z
    .literal('1')
    .optional()
    .transform((valor) => valor === '1'),
  pagina: z.coerce.number().int().min(1).max(10_000).default(1),
});
const esquemaBorrador = z.strictObject({ conversacionId: z.uuid() });
const texto = (limites: { minimo: number; maximo: number }) =>
  z.string().trim().min(limites.minimo).max(limites.maximo);
const esquemaCaso = z.strictObject({
  conversacionId: z.uuid().optional(),
  consulta: texto(LIMITES_CASOS.consulta),
  respuesta: texto(LIMITES_CASOS.respuesta),
});

/**
 * La memoria de casos exitosos del asesor (tarea 7.5, ADR-029). Crear exige reautenticación,
 * como activar un prompt: cambia lo que dice el asesor. Retirar solo lo quita.
 */
@Controller('admin-api/ia/casos')
export class CasosController {
  constructor(@Inject(CasosService) private readonly casos: CasosService) {}

  @Get()
  listar(
    @Query(new ValidacionZod(esquemaFiltroCasos)) filtro: z.output<typeof esquemaFiltroCasos>,
  ) {
    return this.casos.listar(filtro);
  }

  /** Lee la conversación: queda en la auditoría como abrirla. */
  @Get('borrador')
  borrador(
    @Query(new ValidacionZod(esquemaBorrador)) consulta: z.output<typeof esquemaBorrador>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.casos.borrador(consulta.conversacionId, actor);
  }

  @Post()
  @Reautenticacion()
  crear(
    @Body(new ValidacionZod(esquemaCaso)) cuerpo: z.output<typeof esquemaCaso>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.casos.crear(cuerpo, actor);
  }

  @Post(':id/retirar')
  @HttpCode(200)
  retirar(@Param('id', pipeId) id: string, @ActorAdmin() actor: Actor) {
    return this.casos.retirar(id, actor);
  }
}
