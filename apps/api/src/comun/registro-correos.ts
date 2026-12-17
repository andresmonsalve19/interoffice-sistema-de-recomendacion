import { Logger } from '@nestjs/common';
import type { ClientePrisma, TipoCorreo } from '@interoffice/db';

const registro = new Logger('RegistroCorreos');

/**
 * Envía y deja constancia (etapa 9, ADR-044): solo el tipo, cuántos destinatarios y si salió,
 * para repartir el cupo de Brevo del día en el tablero. No poder anotarlo no cambia el envío, y
 * el error del envío sigue su camino. Sin BD (pruebas), solo envía.
 */
export async function enviarYAnotar(
  bd: Pick<ClientePrisma, 'emailSent'> | undefined,
  tipo: TipoCorreo,
  destinatarios: number,
  enviar: () => Promise<unknown>,
): Promise<void> {
  let ok = false;
  try {
    await enviar();
    ok = true;
  } finally {
    if (bd) {
      await bd.emailSent
        .create({ data: { tipo, destinatarios: Math.min(Math.max(destinatarios, 1), 500), ok } })
        .catch((error: unknown) => {
          registro.warn(
            `No se pudo anotar un correo: ${error instanceof Error ? error.name : 'Error'}`,
          );
        });
    }
  }
}
