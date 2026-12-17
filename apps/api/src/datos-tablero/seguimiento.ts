import {
  SEGUIMIENTO_RIESGO_ASUMIDO,
  VERSIONES_AUTORIZACION_CON_SEGUIMIENTO,
} from '@interoffice/shared';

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
      select: { seguimientoVersion: true };
    }): PromiseLike<{ seguimientoVersion: string | null } | null>;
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

/** Qué decide el vínculo; por defecto, lo de `@interoffice/shared` (B94 puntos 20 y 21). */
export interface ReglaSeguimiento {
  versiones?: readonly string[];
  riesgoAsumido?: boolean;
}

/**
 * El cliente y la conversación para un cambio del carrito o un clic en «Hablar con un asesor»
 * (ADR-043, ADR-044). Con el riesgo asumido por el usuario (B94 punto 21), siempre. Si no, solo
 * si el cliente aceptó la casilla aparte del seguimiento comercial (`seguimientoVersion`); sin ella,
 * el dato se guarda sin saber de quién es (B94 punto 20). La conversación es la que se indique
 * (la del turno de Offi) o la más reciente de la sesión.
 */
export async function vinculoDeSeguimiento(
  bd: LectorSeguimiento,
  sesion: { id: string; clienteVerificadoId: string },
  conversacionId?: string,
  regla: ReglaSeguimiento = {},
): Promise<VinculoSeguimiento> {
  const versiones = regla.versiones ?? VERSIONES_AUTORIZACION_CON_SEGUIMIENTO;
  if (!(regla.riesgoAsumido ?? SEGUIMIENTO_RIESGO_ASUMIDO)) {
    if (versiones.length === 0) return SIN_VINCULO;
    const cliente = await bd.client.findUnique({
      where: { id: sesion.clienteVerificadoId },
      select: { seguimientoVersion: true },
    });
    if (!cliente?.seguimientoVersion || !versiones.includes(cliente.seguimientoVersion)) {
      return SIN_VINCULO;
    }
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

/**
 * Quita el cliente y la conversación de los cambios del carrito y los clics en «Hablar con un
 * asesor» de un cliente que no tiene (o retiró) el seguimiento comercial: quedan solo como
 * cifras (Ley 1581, revocación; ADR-045).
 */
export async function desvincularSeguimiento(
  tx: {
    cartEvent: { updateMany(args: object): PromiseLike<unknown> };
    contactClick: { updateMany(args: object): PromiseLike<unknown> };
  },
  clienteId: string,
): Promise<void> {
  const datos = { clientId: null, conversationId: null };
  await tx.cartEvent.updateMany({ where: { clientId: clienteId }, data: datos });
  await tx.contactClick.updateMany({ where: { clientId: clienteId }, data: datos });
}
