import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { CORREO_COMERCIAL, TELEFONOS_COMERCIAL } from '@interoffice/shared';
import { createTransport } from 'nodemailer';
import { ENTORNO } from '../configuracion.js';
import type { Entorno } from '../entorno.js';

export interface EnviadorCorreo {
  /**
   * Avisa al correo registrado que se creó la contraseña del cliente (ADR-036): si no fue él,
   * llama a Interoffice. Falla si el servidor no lo acepta.
   */
  enviarAvisoContrasena(destino: string): Promise<void>;
}

/** El aviso de contraseña creada, en texto plano: sin el nombre, el documento ni la lista. */
export function textoAvisoContrasena(): { asunto: string; texto: string } {
  const telefonos = TELEFONOS_COMERCIAL.join(' o al ');
  return {
    asunto: 'Se creó una contraseña para su cuenta en Interoffice',
    texto: [
      'Se creó una contraseña para entrar con su documento al asesor de Comercializadora Interoffice.',
      '',
      'Si fue usted, no tiene que hacer nada.',
      `Si no fue usted, comuníquese con Interoffice cuanto antes: llame al ${telefonos}, o escriba a ${CORREO_COMERCIAL}.`,
    ].join('\n'),
  };
}

/**
 * Correo por SMTP (context/12 C3: Brevo en producción, Mailpit en desarrollo), con topes cortos.
 * Texto plano, sin el nombre del cliente ni otros datos.
 */
@Injectable()
export class CorreoSmtp implements EnviadorCorreo, OnApplicationShutdown {
  private readonly transporte;

  constructor(@Inject(ENTORNO) private readonly entorno: Entorno) {
    const url = new URL(entorno.SMTP_URL);
    const seguro = url.protocol === 'smtps:';
    this.transporte = createTransport({
      host: url.hostname,
      port: url.port === '' ? (seguro ? 465 : 587) : Number(url.port),
      secure: seguro,
      requireTLS: !seguro && entorno.SMTP_EXIGE_TLS,
      ...(url.username === ''
        ? {}
        : {
            auth: {
              user: decodeURIComponent(url.username),
              pass: decodeURIComponent(url.password),
            },
          }),
      tls: { minVersion: 'TLSv1.2' },
      connectionTimeout: 5_000,
      greetingTimeout: 5_000,
      socketTimeout: 10_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }

  async enviarAvisoContrasena(destino: string): Promise<void> {
    const { asunto, texto } = textoAvisoContrasena();
    await this.transporte.sendMail({
      from: this.entorno.CORREO_REMITENTE,
      to: destino,
      subject: asunto,
      text: texto,
    });
  }

  onApplicationShutdown() {
    this.transporte.close();
  }
}
