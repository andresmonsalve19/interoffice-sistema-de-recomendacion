import { Controller, Get, HttpCode, Inject, Injectable, Param, Post } from '@nestjs/common';
import type { ClientePrisma } from '@interoffice/db';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { type Actor, ActorAdmin } from '../auth-admin/guardia.js';
import { noEncontrado } from '../comun/bd.js';
import { pipeId } from '../comun/esquemas.js';
import { PRISMA } from '../configuracion.js';
import { type EstadoRegla, Limitador, REGLAS } from './limitador.js';

const NO_EXISTE = 'El cliente no existe.';

/** El tope de códigos equivocados de un cliente, como lo ve el panel. */
export interface EstadoCodigos {
  fallidos: number;
  maximo: number;
  bloqueado: boolean;
  /** Cuándo vuelve a recibir códigos por sí solo; nulo si no está bloqueado. */
  hasta: string | null;
}

function presentar(estado: EstadoRegla): EstadoCodigos {
  return {
    fallidos: estado.usados,
    maximo: estado.maximo,
    bloqueado: estado.llena,
    hasta: estado.hasta?.toISOString() ?? null,
  };
}

/**
 * El tope de códigos equivocados al día de un cliente (context/12 B32, punto 9). Quien conoce el
 * documento de un cliente puede llenarlo a propósito; el admin lo libera desde el panel (B36).
 */
@Injectable()
export class CodigosClienteService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(Limitador) private readonly limitador: Limitador,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
  ) {}

  async estado(clienteId: string): Promise<EstadoCodigos> {
    await this.exigirCliente(this.bd, clienteId);
    return presentar(await this.limitador.estado(REGLAS.codigoFallido, clienteId));
  }

  /**
   * Libera al cliente para que pida y use un código ya: borra sus códigos equivocados del día,
   * los códigos pedidos en la última hora y minuto, y los intentos de identificarse con su
   * documento desde cualquier conexión. Los de cada conexión (documento e IP) no se pueden
   * ubicar sin la IP y vencen solos en una hora. Lo audita con lo que contaba en ese momento.
   */
  async liberar(clienteId: string, actor: Actor): Promise<EstadoCodigos> {
    await this.bd.$transaction(async (tx) => {
      const cliente = await this.exigirCliente(tx, clienteId);
      const [fallidos, pedidos] = await Promise.all([
        this.limitador.estado(REGLAS.codigoFallido, clienteId, tx),
        this.limitador.estado(REGLAS.codigoHora, clienteId, tx),
      ]);
      await this.limitador.reiniciar(REGLAS.codigoFallido, clienteId, tx);
      await this.limitador.reiniciar(REGLAS.codigoHora, clienteId, tx);
      await this.limitador.reiniciar(REGLAS.codigoMinuto, clienteId, tx);
      await this.limitador.reiniciar(
        REGLAS.identificarDocumentoTotal,
        `${cliente.tipoDoc}:${cliente.documento}`,
        tx,
      );
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'cliente.codigos_liberados',
          entidad: 'Client',
          entidadId: clienteId,
          antes: { codigosFallidos: fallidos.usados, codigosPedidos: pedidos.usados },
          despues: { codigosFallidos: 0, codigosPedidos: 0 },
        },
        tx,
      );
    });
    return this.estado(clienteId);
  }

  private async exigirCliente(bd: Pick<ClientePrisma, 'client'>, id: string) {
    const cliente = await bd.client.findUnique({
      where: { id },
      select: { tipoDoc: true, documento: true },
    });
    if (!cliente) throw noEncontrado(NO_EXISTE);
    return cliente;
  }
}

/** Ver y liberar el tope de códigos equivocados de un cliente (tarea 4.2). */
@Controller('admin-api/clientes/:id/codigos')
export class CodigosClienteController {
  constructor(@Inject(CodigosClienteService) private readonly codigos: CodigosClienteService) {}

  @Get()
  estado(@Param('id', pipeId) id: string) {
    return this.codigos.estado(id);
  }

  @Post('liberar')
  @HttpCode(200)
  liberar(@Param('id', pipeId) id: string, @ActorAdmin() actor: Actor) {
    return this.codigos.liberar(id, actor);
  }
}
