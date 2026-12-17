import { VERSIONES_AUTORIZACION_CON_SEGUIMIENTO } from '@interoffice/shared';

/** De quién es un dato del tablero: los dos en `null` si no se puede saber (Ley 1581). */
export interface VinculoSeguimiento {
  clientId: string | null;
  conversationId: string | null;
}

/** Lo que lee: la autorización del cliente y su conversación más reciente (BD o transacción). */
interface LectorSeguimiento {
  client: {
    findUnique(args: {
      where: { id: string };
      select: { habeasDataVersion: true };
    }): PromiseLike<{ habeasDataVersion: string | null } | null>;
  };
  conversation: {
    findFirst(args: {
      where: { clientSessionId: string };
      orderBy: { updatedAt?: 'desc'; id?: 'desc' }[];
      select: { id: true };
    }): PromiseLike<{ id: string } | null>;
  };
}

const SIN_VINCULO: VinculoSeguimiento = { clientId: null, conversationId: null };

/**
 * El cliente y la conversación para un cambio del carrito o un clic en «Hablar con un asesor»
 * (ADR-043). Solo si el cliente aceptó una autorización de datos que cubre el seguimiento
 * comercial; si no, el dato se guarda sin saber de quién es (decisión del usuario, B94 punto
 * 20). La conversación es la que se indique (la del turno de Offi) o la más reciente de la sesión.
 */
export async function vinculoDeSeguimiento(
  bd: LectorSeguimiento,
  sesion: { id: string; clienteVerificadoId: string },
  conversacionId?: string,
  versiones: readonly string[] = VERSIONES_AUTORIZACION_CON_SEGUIMIENTO,
): Promise<VinculoSeguimiento> {
  if (versiones.length === 0) return SIN_VINCULO;
  const cliente = await bd.client.findUnique({
    where: { id: sesion.clienteVerificadoId },
    select: { habeasDataVersion: true },
  });
  if (!cliente?.habeasDataVersion || !versiones.includes(cliente.habeasDataVersion)) {
    return SIN_VINCULO;
  }
  const conversationId =
    conversacionId ??
    (
      await bd.conversation.findFirst({
        where: { clientSessionId: sesion.id },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        select: { id: true },
      })
    )?.id ??
    null;
  return { clientId: sesion.clienteVerificadoId, conversationId };
}
