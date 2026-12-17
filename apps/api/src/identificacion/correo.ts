import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import {
  CORREO_COMERCIAL,
  TELEFONOS_COMERCIAL,
  VIGENCIA_ENLACE_RECUPERACION_MIN,
} from '@interoffice/shared';
import { createTransport } from 'nodemailer';
import { ENTORNO } from '../configuracion.js';
import type { Entorno } from '../entorno.js';

export interface EnviadorCorreo {
  /**
   * Avisa al correo registrado que se creó la contraseña del cliente (ADR-036): si no fue él,
   * llama a Interoffice. Falla si el servidor no lo acepta.
   */
  enviarAvisoContrasena(destino: string): Promise<void>;
  /**
   * Manda al correo registrado el enlace para cambiar la contraseña olvidada (ADR-038). Falla si
   * el servidor no lo acepta.
   */
  enviarEnlaceRecuperacion(destino: string, enlace: string): Promise<void>;
  /** Avisa al correo registrado que la contraseña se cambió con un enlace (ADR-038). */
  enviarAvisoContrasenaCambiada(destino: string): Promise<void>;
}

/** «llame al … o al …, o escriba a …»: a quién acudir si no fue el cliente. */
function contactoComercial(): string {
  const telefonos = TELEFONOS_COMERCIAL.join(' o al ');
  return `llame al ${telefonos}, o escriba a ${CORREO_COMERCIAL}`;
}

/** El aviso de contraseña creada, en texto plano: sin el nombre, el documento ni la lista. */
export function textoAvisoContrasena(): { asunto: string; texto: string } {
  return {
    asunto: 'Se creó una contraseña para su cuenta en Interoffice',
    texto: [
      'Se creó una contraseña para entrar con su documento al asesor de Comercializadora Interoffice.',
      '',
      'Si fue usted, no tiene que hacer nada.',
      `Si no fue usted, comuníquese con Interoffice cuanto antes: ${contactoComercial()}.`,
    ].join('\n'),
  };
}

/**
 * El enlace para cambiar la contraseña, en texto plano: sin el nombre, el documento ni la lista.
 * El enlace es lo único que sirve para entrar; el correo dice que no se comparta.
 */
export function textoEnlaceRecuperacion(enlace: string): { asunto: string; texto: string } {
  return {
    asunto: 'Cambie su contraseña de Interoffice',
    texto: [
      'Pidieron cambiar la contraseña para entrar con su documento al asesor de Comercializadora Interoffice.',
      '',
      'Para elegir una nueva, abra este enlace:',
      enlace,
      '',
      `El enlace sirve una sola vez y durante ${VIGENCIA_ENLACE_RECUPERACION_MIN} minutos. No lo comparta: quien lo tenga puede cambiar su contraseña.`,
      '',
      'Si no lo pidió usted, ignore este correo: su contraseña sigue igual.',
    ].join('\n'),
  };
}

/** El aviso de contraseña cambiada con el enlace, en texto plano y sin datos del cliente. */
export function textoAvisoContrasenaCambiada(): { asunto: string; texto: string } {
  return {
    asunto: 'Se cambió la contraseña de su cuenta en Interoffice',
    texto: [
      'Se cambió la contraseña para entrar con su documento al asesor de Comercializadora Interoffice, con el enlace que enviamos a este correo.',
      '',
      'Si fue usted, no tiene que hacer nada.',
      `Si no fue usted, comuníquese con Interoffice cuanto antes: ${contactoComercial()}.`,
    ].join('\n'),
  };
}

/** El transporte SMTP de la API, con topes cortos y TLS 1.2 o más; lo comparte el del panel. */
export function crearTransporteSmtp(entorno: Pick<Entorno, 'SMTP_URL' | 'SMTP_EXIGE_TLS'>) {
  const url = new URL(entorno.SMTP_URL);
  const seguro = url.protocol === 'smtps:';
  return createTransport({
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

/**
 * Correo por SMTP (context/12 C3: Brevo en producción, Mailpit en desarrollo), con topes cortos.
 * Texto plano, sin el nombre del cliente ni otros datos.
 */
@Injectable()
export class CorreoSmtp implements EnviadorCorreo, OnApplicationShutdown {
  private readonly transporte;

  constructor(@Inject(ENTORNO) private readonly entorno: Entorno) {
    this.transporte = crearTransporteSmtp(entorno);
  }

  enviarAvisoContrasena(destino: string): Promise<void> {
    return this.enviar(destino, textoAvisoContrasena());
  }

  enviarEnlaceRecuperacion(destino: string, enlace: string): Promise<void> {
    return this.enviar(destino, textoEnlaceRecuperacion(enlace));
  }

  enviarAvisoContrasenaCambiada(destino: string): Promise<void> {
    return this.enviar(destino, textoAvisoContrasenaCambiada());
  }

  private async enviar(destino: string, { asunto, texto }: { asunto: string; texto: string }) {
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
