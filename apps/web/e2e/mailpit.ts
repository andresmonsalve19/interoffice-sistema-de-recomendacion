import { DIGITOS_CODIGO } from '@interoffice/shared';

/**
 * Lectura de los códigos que la API envía a Mailpit (solo en desarrollo: SMTP localhost:1025).
 * Se busca por destinatario y por hora, para no leer un correo viejo ni el de otra prueba.
 */
const MAILPIT = process.env['E2E_MAILPIT_URL'] ?? 'http://localhost:8025';
const PATRON_CODIGO = new RegExp(`\\b(\\d{${DIGITOS_CODIGO}})\\b`);

interface Resumen {
  ID: string;
  Created: string;
  Subject: string;
  To: { Address: string }[];
}

export async function esperarCodigo(destinatario: string, desde: Date): Promise<string> {
  const limite = Date.now() + 20_000;
  while (Date.now() < limite) {
    const respuesta = await fetch(`${MAILPIT}/api/v1/messages?limit=20`);
    const { messages } = (await respuesta.json()) as { messages: Resumen[] };
    const correo = messages.find(
      (m) =>
        new Date(m.Created).getTime() >= desde.getTime() - 1000 &&
        m.To.some((t) => t.Address.toLowerCase() === destinatario.toLowerCase()),
    );
    if (correo) {
      const detalle = (await (await fetch(`${MAILPIT}/api/v1/message/${correo.ID}`)).json()) as {
        Text: string;
      };
      const codigo = PATRON_CODIGO.exec(detalle.Text)?.[1];
      if (codigo) return codigo;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No llegó el código a ${destinatario}`);
}
