import { Body, Controller, HttpCode, Inject, Post, UseGuards } from '@nestjs/common';
import { LARGO_MAXIMO_COMENTARIO_SOLICITUD, type SolicitudAsesorCreada } from '@interoffice/shared';
import { z } from 'zod';
import { textoLargo } from '../comun/esquemas.js';
import { ValidacionZod } from '../comun/validacion.js';
import { Limitador, type Regla } from '../identificacion/limitador.js';
import { GuardiaCliente, SesionDelCliente } from '../sesion-cliente/guardia-cliente.js';
import type { SesionValidada } from '../sesion-cliente/sesion-cliente.service.js';
import { SolicitudAsesorService } from './solicitud-asesor.service.js';

/** Una por cliente cada hora, desde cualquier sesión (decisión del usuario, 2026-12-21). */
export const REGLA_SOLICITUD_ASESOR = {
  nombre: 'solicitud-asesor-cliente',
  max: 1,
  ventanaMs: 60 * 60_000,
  mensaje:
    'Ya enviamos su solicitud a un asesor en la última hora. Si necesita algo más, llame o ' +
    'escriba a comercial.',
  silenciosa: true,
} as const satisfies Regla;

/** Solo el comentario: el cliente, la cotización y los asesores los pone el servidor. */
const esquemaSolicitud = z.strictObject({
  comentario: textoLargo(LARGO_MAXIMO_COMENTARIO_SOLICITUD).optional(),
});

/** El cliente pide que lo contacte un asesor (ADR-050). */
@Controller('api/cliente/solicitud-asesor')
@UseGuards(GuardiaCliente)
export class SolicitudAsesorController {
  constructor(
    @Inject(SolicitudAsesorService) private readonly solicitudes: SolicitudAsesorService,
    @Inject(Limitador) private readonly limitador: Limitador,
  ) {}

  @Post()
  @HttpCode(201)
  async crear(
    @Body(new ValidacionZod(esquemaSolicitud)) cuerpo: z.output<typeof esquemaSolicitud>,
    @SesionDelCliente() sesion: SesionValidada,
  ): Promise<SolicitudAsesorCreada> {
    const usados = await this.limitador.consumir([
      { regla: REGLA_SOLICITUD_ASESOR, valor: sesion.clienteVerificadoId },
    ]);
    try {
      return await this.solicitudes.crear(sesion, cuerpo.comentario ?? null);
    } catch (error) {
      // Una solicitud que no quedó en camino no gasta la de esta hora.
      await this.limitador.liberar(usados);
      throw error;
    }
  }
}
