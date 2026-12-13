import { Inject, Injectable } from '@nestjs/common';
import type { ClientePrisma } from '@interoffice/db';
import { ocultarDatosPersonales, type ValorRetroalimentacion } from '@interoffice/shared';
import { ErrorApi } from '../../comun/error-api.js';
import { PRISMA, RELOJ, type Reloj } from '../../configuracion.js';
import type { SesionValidada } from '../../sesion-cliente/sesion-cliente.service.js';
import { ChatService } from '../chat/chat.service.js';

export interface VotoRespuesta {
  conversacionId: string;
  mensajeId: string;
  valor: ValorRetroalimentacion;
  comentario?: string | undefined;
}

/** Lo que se espera a que quede guardada la respuesta que se acaba de recibir. */
export const ESPERA_GUARDADO_MS = 5_000;

const NO_EXISTE = 'La respuesta no existe o no se puede calificar.';

/**
 * La calificación de las respuestas del asesor (tarea 6.4, ADR-024). Solo la sesión dueña de
 * la conversación califica, y solo una respuesta terminada del asesor; un voto por respuesta.
 */
@Injectable()
export class RetroalimentacionService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(ChatService) private readonly chat: ChatService,
    @Inject(RELOJ) private readonly reloj: Reloj,
  ) {}

  async votar(sesion: SesionValidada, voto: VotoRespuesta): Promise<void> {
    if (await this.guardar(sesion, voto)) return;
    // La web recibe el id al empezar la respuesta y ve el final un instante antes de que se
    // guarde: si es la del turno en curso, se espera ese guardado y se intenta otra vez.
    if (
      !(await this.chat.esperarGuardado(sesion.id, voto.mensajeId, ESPERA_GUARDADO_MS)) ||
      !(await this.guardar(sesion, voto))
    ) {
      throw new ErrorApi(404, 'no_encontrado', NO_EXISTE);
    }
  }

  /**
   * Guarda el voto si la respuesta se puede calificar, en una transacción que pone la sesión en
   * fila (FOR NO KEY UPDATE). Así los votos de una sesión van de a uno (el upsert no choca con
   * otro voto suyo) y chocan con la supresión del cliente, que bloquea sus sesiones antes de
   * borrar el texto de sus conversaciones: un comentario no queda guardado después (docs/03 §31).
   */
  private async guardar(sesion: SesionValidada, voto: VotoRespuesta): Promise<boolean> {
    // Sin correos ni números largos: el panel no los necesita para entender la queja, y el
    // comentario de un visitante sin cliente no se podría suprimir (ADR-024).
    const comentario =
      voto.comentario === undefined ? null : ocultarDatosPersonales(voto.comentario);
    return this.bd.$transaction(async (tx) => {
      const viva = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "ClientSession"
        WHERE id = ${sesion.id}::uuid AND "revokedAt" IS NULL
          AND "expiresAt" > ${new Date(this.reloj())}
        FOR NO KEY UPDATE`;
      if (viva.length === 0) return false;
      // Una respuesta del asesor con texto (una cortada queda vacía), de esa conversación y de
      // una conversación de la sesión. Lo ajeno y lo inexistente dan lo mismo.
      const mensaje = await tx.message.findFirst({
        where: {
          id: voto.mensajeId,
          conversationId: voto.conversacionId,
          rol: 'ASISTENTE',
          contenido: { not: '' },
          conversacion: { clientSessionId: sesion.id },
        },
        select: { id: true },
      });
      if (!mensaje) return false;
      // Un voto por respuesta (índice único): votar otra vez cambia el valor y el comentario.
      await tx.feedback.upsert({
        where: { messageId: voto.mensajeId },
        create: {
          conversationId: voto.conversacionId,
          messageId: voto.mensajeId,
          valor: voto.valor,
          comentario,
        },
        update: { valor: voto.valor, comentario },
      });
      return true;
    });
  }
}
