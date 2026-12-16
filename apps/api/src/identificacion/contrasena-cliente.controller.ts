import { Controller, Get, HttpCode, Inject, Injectable, Param, Post } from '@nestjs/common';
import type { ClientePrisma } from '@interoffice/db';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { type Actor, ActorAdmin, Reautenticacion } from '../auth-admin/guardia.js';
import { noEncontrado } from '../comun/bd.js';
import { pipeId } from '../comun/esquemas.js';
import { PRISMA, RELOJ, type Reloj } from '../configuracion.js';
import { Limitador, REGLAS } from './limitador.js';

const NO_EXISTE = 'El cliente no existe.';

/** La contraseña de un cliente como la ve el panel: si la tiene, nunca el hash. */
export interface EstadoContrasena {
  tiene: boolean;
  /** Cuándo la creó; nulo si no tiene. */
  creadaAt: string | null;
  /** Contraseñas equivocadas en las últimas 24 horas, desde cualquier conexión. */
  fallidos: number;
  maximo: number;
  bloqueado: boolean;
  /** Cuándo puede volver a intentar por sí solo; nulo si no está bloqueado. */
  hasta: string | null;
}

type Transaccion = Pick<
  ClientePrisma,
  'client' | 'clientSession' | 'auditLog' | 'rateLimitHit' | '$queryRaw'
>;

/**
 * La contraseña del cliente desde el panel (ADR-036). Si el cliente la olvida, o dice que otro
 * la creó por él, el admin la borra y el cliente crea una nueva la próxima vez que entra. El tope
 * de contraseñas equivocadas lo puede llenar a propósito quien conoce el documento: el admin lo
 * libera.
 */
@Injectable()
export class ContrasenaClienteService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(Limitador) private readonly limitador: Limitador,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
  ) {}

  async estado(clienteId: string): Promise<EstadoContrasena> {
    const cliente = await this.bd.client.findUnique({
      where: { id: clienteId },
      select: { contrasenaAt: true },
    });
    if (!cliente) throw noEncontrado(NO_EXISTE);
    const tope = await this.limitador.estado(REGLAS.contrasenaFallidaTotal, clienteId);
    return {
      tiene: cliente.contrasenaAt !== null,
      creadaAt: cliente.contrasenaAt?.toISOString() ?? null,
      fallidos: tope.usados,
      maximo: tope.maximo,
      bloqueado: tope.llena,
      hasta: tope.hasta?.toISOString() ?? null,
    };
  }

  /**
   * Borra la contraseña, cierra las sesiones del cliente y pone en cero sus intentos: la próxima
   * vez crea una nueva. Con la fila bloqueada, como la creación y la entrada del cliente.
   */
  async borrar(clienteId: string, actor: Actor): Promise<EstadoContrasena> {
    await this.bd.$transaction(async (tx) => {
      const cliente = await this.bloquear(tx, clienteId);
      const ahora = new Date(this.reloj());
      const { count: sesionesCerradas } = await tx.clientSession.updateMany({
        where: { clientId: clienteId, revokedAt: null },
        data: { revokedAt: ahora },
      });
      await tx.client.update({
        where: { id: clienteId },
        data: { contrasenaHash: null, contrasenaAt: null },
        select: { id: true },
      });
      // Un enlace pendiente para cambiarla (ADR-038) tampoco sirve: empieza de cero.
      await tx.clientPasswordReset.deleteMany({ where: { clientId: clienteId } });
      const intentos = await this.reiniciarIntentos(tx, clienteId, cliente);
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'cliente.contrasena_borrada',
          entidad: 'Client',
          entidadId: clienteId,
          antes: { tieneContrasena: cliente.contrasenaAt !== null, intentosFallidos: intentos },
          despues: { tieneContrasena: false, intentosFallidos: 0, sesionesCerradas },
        },
        tx,
      );
    });
    return this.estado(clienteId);
  }

  /**
   * Pone en cero las contraseñas equivocadas del día y los intentos de identificarse con su
   * documento desde cualquier conexión. Los de cada conexión (cliente o documento con la IP) no
   * se pueden ubicar sin la IP y vencen solos en una hora.
   */
  async liberar(clienteId: string, actor: Actor): Promise<EstadoContrasena> {
    await this.bd.$transaction(async (tx) => {
      const cliente = await this.bloquear(tx, clienteId);
      const intentos = await this.reiniciarIntentos(tx, clienteId, cliente);
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'cliente.intentos_liberados',
          entidad: 'Client',
          entidadId: clienteId,
          antes: { intentosFallidos: intentos },
          despues: { intentosFallidos: 0 },
        },
        tx,
      );
    });
    return this.estado(clienteId);
  }

  /** Devuelve cuántas contraseñas equivocadas contaba antes de borrarlas. */
  private async reiniciarIntentos(
    tx: Transaccion,
    clienteId: string,
    cliente: { tipoDoc: string; documento: string },
  ): Promise<number> {
    const { usados } = await this.limitador.estado(REGLAS.contrasenaFallidaTotal, clienteId, tx);
    await this.limitador.reiniciar(REGLAS.contrasenaFallidaTotal, clienteId, tx);
    await this.limitador.reiniciar(
      REGLAS.identificarDocumentoTotal,
      `${cliente.tipoDoc}:${cliente.documento}`,
      tx,
    );
    return usados;
  }

  private async bloquear(tx: Transaccion, id: string) {
    const filas = await tx.$queryRaw<
      { tipoDoc: string; documento: string; contrasenaAt: Date | null }[]
    >`
      SELECT "tipoDoc"::text AS "tipoDoc", documento, "contrasenaAt"
      FROM "Client" WHERE id = ${id}::uuid
      FOR UPDATE`;
    const cliente = filas[0];
    if (!cliente) throw noEncontrado(NO_EXISTE);
    return cliente;
  }
}

/** Ver, borrar y liberar la contraseña de un cliente (ADR-036). */
@Controller('admin-api/clientes/:id/contrasena')
export class ContrasenaClienteController {
  constructor(
    @Inject(ContrasenaClienteService) private readonly contrasenas: ContrasenaClienteService,
  ) {}

  @Get()
  estado(@Param('id', pipeId) id: string) {
    return this.contrasenas.estado(id);
  }

  /** Deja al cliente sin poder entrar hasta crear otra: pide reautenticación. */
  @Post('borrar')
  @HttpCode(200)
  @Reautenticacion()
  borrar(@Param('id', pipeId) id: string, @ActorAdmin() actor: Actor) {
    return this.contrasenas.borrar(id, actor);
  }

  @Post('liberar')
  @HttpCode(200)
  liberar(@Param('id', pipeId) id: string, @ActorAdmin() actor: Actor) {
    return this.contrasenas.liberar(id, actor);
  }
}
