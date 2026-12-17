import type { ClientePrisma, TipoCorreo } from '@interoffice/db';

/**
 * Deja constancia de un correo que salió o falló (etapa 9, ADR-044): solo el tipo, cuántos
 * destinatarios y si salió, para repartir el cupo de Brevo del día en el tablero. Nunca lanza:
 * no poder anotarlo no cambia si el correo salió.
 */
export type RegistrarCorreo = (
  tipo: TipoCorreo,
  destinatarios: number,
  ok: boolean,
) => Promise<void>;

/** No anota nada (las pruebas y los procesos sin BD). */
export const sinRegistro: RegistrarCorreo = () => Promise.resolve();

export function registroEnBd(
  bd: Pick<ClientePrisma, 'emailSent'>,
  log: (texto: string) => void,
): RegistrarCorreo {
  return async (tipo, destinatarios, ok) => {
    try {
      await bd.emailSent.create({
        data: { tipo, destinatarios: Math.min(Math.max(destinatarios, 1), 500), ok },
      });
    } catch (error) {
      log(
        `[correos] no se pudo anotar un correo: ${error instanceof Error ? error.name : 'Error'}`,
      );
    }
  };
}

/** Envía y anota el resultado; el error del envío sigue su camino. */
export async function conRegistro(
  registrar: RegistrarCorreo,
  tipo: TipoCorreo,
  destinatarios: number,
  enviar: () => Promise<unknown>,
): Promise<void> {
  try {
    await enviar();
  } catch (error) {
    await registrar(tipo, destinatarios, false);
    throw error;
  }
  await registrar(tipo, destinatarios, true);
}
