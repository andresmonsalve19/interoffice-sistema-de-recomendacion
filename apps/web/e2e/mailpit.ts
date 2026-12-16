/**
 * Lectura de los correos que la API envía a Mailpit (solo en desarrollo: SMTP localhost:1025).
 * Se busca por destinatario y por hora, para no leer un correo viejo ni el de otra prueba.
 */
const MAILPIT = process.env['E2E_MAILPIT_URL'] ?? 'http://localhost:8025';

interface Resumen {
  ID: string;
  Created: string;
  Subject: string;
  To: { Address: string }[];
}

/** El primer correo a `destinatario` desde `desde` con ese asunto; falla si no llega en 20 s. */
export async function esperarCorreo(
  destinatario: string,
  asunto: string,
  desde: Date,
): Promise<{ asunto: string; texto: string }> {
  const limite = Date.now() + 20_000;
  while (Date.now() < limite) {
    const respuesta = await fetch(`${MAILPIT}/api/v1/messages?limit=20`);
    const { messages } = (await respuesta.json()) as { messages: Resumen[] };
    const correo = messages.find(
      (m) =>
        new Date(m.Created).getTime() >= desde.getTime() - 1000 &&
        m.Subject === asunto &&
        m.To.some((t) => t.Address.toLowerCase() === destinatario.toLowerCase()),
    );
    if (correo) {
      const detalle = (await (await fetch(`${MAILPIT}/api/v1/message/${correo.ID}`)).json()) as {
        Text: string;
      };
      return { asunto: correo.Subject, texto: detalle.Text };
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No llegó el correo «${asunto}» a ${destinatario}`);
}
