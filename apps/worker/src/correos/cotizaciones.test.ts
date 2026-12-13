import { describe, expect, it } from 'vitest';
import { enviadorSmtp } from './cotizaciones.js';

describe('enviadorSmtp', () => {
  it('envía el PDF adjunto desde el remitente fijo, con respuesta a comercial', async () => {
    const enviados: object[] = [];
    const enviador = enviadorSmtp(
      {
        sendMail: (mensaje) => {
          enviados.push(mensaje);
          return Promise.resolve();
        },
      },
      'Interoffice <no-responder@interoffice.localhost>',
    );
    const datos = Buffer.from('%PDF-1.7');
    await enviador.enviar({
      para: ['cliente@prueba.test'],
      asunto: 'Asunto',
      texto: 'Texto',
      adjunto: { nombre: 'cotizacion-000001.pdf', datos },
    });
    expect(enviados).toEqual([
      {
        from: 'Interoffice <no-responder@interoffice.localhost>',
        to: ['cliente@prueba.test'],
        replyTo: 'comercial@interoffice.com.co',
        subject: 'Asunto',
        text: 'Texto',
        attachments: [
          { filename: 'cotizacion-000001.pdf', content: datos, contentType: 'application/pdf' },
        ],
      },
    ]);
  });
});
