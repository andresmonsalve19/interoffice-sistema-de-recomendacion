import type { ValorRetroalimentacion } from '@interoffice/shared';
import { pedirApi } from './api';

/** Una conversación guardada del cliente, como la lista la API (ADR-037). */
export interface ResumenConversacion {
  id: string;
  titulo: string;
  /** El último mensaje, en ISO 8601. */
  ultimoMensaje: string;
  preguntas: number;
}

export type MensajeGuardado =
  | { id: string; rol: 'cliente'; texto: string }
  | {
      id: string;
      rol: 'asesor';
      texto: string;
      /** La nota del guardián, aparte, como la vio el cliente. */
      nota: string | null;
      interrumpida: boolean;
      /** Los productos de sus tarjetas: el precio se pide aparte, con la lista de la sesión. */
      ids: string[];
      voto: ValorRetroalimentacion | null;
    };

export interface ConversacionGuardada {
  id: string;
  mensajes: MensajeGuardado[];
  /** Llegó al tope de mensajes: se lee, pero no se sigue. */
  llena: boolean;
}

/** Las conversaciones guardadas del cliente, la más reciente primero. */
export async function listarConversaciones(senal?: AbortSignal): Promise<ResumenConversacion[]> {
  const { conversaciones } = await pedirApi<{ conversaciones: ResumenConversacion[] }>(
    'conversaciones',
    senal ? { senal } : {},
  );
  return conversaciones;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Abre una conversación guardada: la API la pasa a la sesión de ahora para seguirla. */
export async function abrirConversacion(
  id: string,
  senal?: AbortSignal,
): Promise<ConversacionGuardada> {
  // Solo ids de la lista: nada más entra en la ruta.
  if (!UUID.test(id)) throw new Error('Id de conversación inválido.');
  return pedirApi<ConversacionGuardada>(`conversaciones/${id}/abrir`, {
    metodo: 'POST',
    ...(senal ? { senal } : {}),
  });
}

const DIA = 86_400_000;
const hora = new Intl.DateTimeFormat('es-CO', {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'America/Bogota',
});
const fecha = new Intl.DateTimeFormat('es-CO', {
  day: 'numeric',
  month: 'long',
  timeZone: 'America/Bogota',
});
const fechaConAno = new Intl.DateTimeFormat('es-CO', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'America/Bogota',
});
const diaBogota = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' });

/**
 * Cuándo fue el último mensaje, como se dice en Colombia: «Hoy, 3:45 p. m.», «Ayer, 9:10 a. m.»,
 * «12 de diciembre» o, de otro año, «12 de diciembre de 2025». En la hora de Bogotá.
 */
export function cuando(iso: string, ahora = new Date()): string {
  const momento = new Date(iso);
  if (Number.isNaN(momento.getTime())) return '';
  const dia = diaBogota.format(momento);
  if (dia === diaBogota.format(ahora)) return `Hoy, ${hora.format(momento)}`;
  if (dia === diaBogota.format(new Date(ahora.getTime() - DIA))) {
    return `Ayer, ${hora.format(momento)}`;
  }
  const mismoAno = dia.slice(0, 4) === diaBogota.format(ahora).slice(0, 4);
  return (mismoAno ? fecha : fechaConAno).format(momento);
}
