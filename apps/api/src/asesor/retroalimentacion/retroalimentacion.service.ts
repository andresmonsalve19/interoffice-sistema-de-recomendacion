import { Inject, Injectable } from '@nestjs/common';
import type { ClientePrisma } from '@interoffice/db';
import type { ValorRetroalimentacion } from '@interoffice/shared';
import { ErrorApi } from '../../comun/error-api.js';
import { PRISMA } from '../../configuracion.js';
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
  ) {}

  async votar(sesion: SesionValidada, voto: VotoRespuesta): Promise<void> {
    if (!(await this.calificable(sesion, voto))) {
      // La web recibe el id al empezar la respuesta y ve el final un instante antes de que se
      // guarde: se espera ese guardado y se busca otra vez.
      await this.chat.esperarGuardado(sesion.id, ESPERA_GUARDADO_MS);
      if (!(await this.calificable(sesion, voto))) {
        throw new ErrorApi(404, 'no_encontrado', NO_EXISTE);
      }
    }
    const comentario = voto.comentario ?? null;
    // Un voto por respuesta (índice único): votar otra vez cambia el valor y el comentario.
    await this.bd.feedback.upsert({
      where: { messageId: voto.mensajeId },
      create: {
        conversationId: voto.conversacionId,
        messageId: voto.mensajeId,
        valor: voto.valor,
        comentario,
      },
      update: { valor: voto.valor, comentario },
    });
  }

  /**
   * Si el mensaje es una respuesta del asesor con texto (una cortada queda vacía), de esa
   * conversación y de una conversación de la sesión. Lo ajeno y lo inexistente dan lo mismo.
   */
  private async calificable(sesion: SesionValidada, voto: VotoRespuesta): Promise<boolean> {
    const mensaje = await this.bd.message.findFirst({
      where: {
        id: voto.mensajeId,
        conversationId: voto.conversacionId,
        rol: 'ASISTENTE',
        contenido: { not: '' },
        conversacion: { clientSessionId: sesion.id },
      },
      select: { id: true },
    });
    return mensaje !== null;
  }
}
