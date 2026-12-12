import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { VIGENCIA_CODIGO_MS } from '@interoffice/shared';
import { createTransport } from 'nodemailer';
import { ENTORNO } from '../configuracion.js';
import type { Entorno } from '../entorno.js';

export interface EnviadorCorreo {
  /** Envía el código de la lista 2 al correo registrado. Falla si el servidor no lo acepta. */
  enviarCodigo(destino: string, codigo: string): Promise<void>;
}

/**
 * Correo por SMTP (context/12 C3: Brevo en producción, Mailpit en desarrollo). Se envía en la
 * misma solicitud, con topes cortos: el código en claro nunca pasa por la cola ni por la BD.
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

  async enviarCodigo(destino: string, codigo: string): Promise<void> {
    const minutos = Math.round(VIGENCIA_CODIGO_MS / 60_000);
    await this.transporte.sendMail({
      from: this.entorno.CORREO_REMITENTE,
      to: destino,
      subject: 'Su código de acceso a Interoffice',
      text: [
        `Su código para ver sus precios en el asesor de Interoffice es: ${codigo}`,
        '',
        `Vence en ${minutos} minutos. No lo comparta con nadie.`,
        'Si usted no lo pidió, ignore este correo.',
      ].join('\n'),
    });
  }

  onApplicationShutdown() {
    this.transporte.close();
  }
}
