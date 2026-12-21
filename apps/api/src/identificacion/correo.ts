import { Inject, Injectable, type OnApplicationShutdown, Optional } from '@nestjs/common';
import { AjustesService } from '../ajustes/ajustes.service.js';
import {
  contarDestinos,
  type DestinosCorreo,
  destinosVigentes,
  type IdCorreo,
  rellenarCorreo,
  repartirDestinos,
  telefonoConNombre,
  type TextoCorreo,
  textoOriginal,
  valoresOriginales,
  type ValoresAjustes,
  VIGENCIA_ENLACE_RECUPERACION_MIN,
} from '@interoffice/shared';
import { createTransport } from 'nodemailer';
import type { ClientePrisma, TipoCorreo } from '@interoffice/db';
import { enviarYAnotar } from '../comun/registro-correos.js';
import { ENTORNO, PRISMA } from '../configuracion.js';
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

/** Lo de Configuración que llevan los correos del cliente (ADR-042). */
export interface FuenteCorreos {
  leer(grupo: 'empresa'): Promise<ValoresAjustes<'empresa'>>;
  leerCorreo(id: IdCorreo): Promise<{ texto: TextoCorreo }>;
  /** A quién más llega (ADR-050). */
  leerDestinos(id: IdCorreo): Promise<DestinosCorreo>;
}

/** Sin Configuración (pruebas): los originales. */
export const CORREOS_ORIGINALES: FuenteCorreos = {
  leer: () => Promise.resolve(valoresOriginales('empresa')),
  leerCorreo: (id) => Promise.resolve({ texto: textoOriginal(id) }),
  leerDestinos: (id) => Promise.resolve(destinosVigentes(id, null)),
};

/** Lo de la empresa que llevan los avisos: «313… (Ana) o al 314… (Luis)» y el correo de comercial. */
function contactoDe(empresa: ValoresAjustes<'empresa'>) {
  return {
    telefonos: empresa.asesores.map(telefonoConNombre).join(' o al '),
    correo_comercial: empresa.correoComercial,
  };
}

/** Un correo de texto plano, sin el nombre, el documento ni la lista del cliente. */
export function redactar(
  texto: TextoCorreo,
  valores: Readonly<Record<string, string>>,
): { asunto: string; texto: string } {
  return {
    asunto: rellenarCorreo(texto.asuntos[0] ?? '', valores),
    texto: rellenarCorreo(texto.cuerpo, valores),
  };
}

/** El aviso de contraseña creada con los textos originales (lo que se envía sin cambios). */
export function textoAvisoContrasena(
  texto: TextoCorreo = textoOriginal('contrasena_creada'),
  empresa: ValoresAjustes<'empresa'> = valoresOriginales('empresa'),
): { asunto: string; texto: string } {
  return redactar(texto, contactoDe(empresa));
}

/**
 * El enlace para cambiar la contraseña. El enlace es lo único que sirve para entrar; el correo
 * dice que no se comparta.
 */
export function textoEnlaceRecuperacion(
  enlace: string,
  texto: TextoCorreo = textoOriginal('enlace_recuperacion'),
): { asunto: string; texto: string } {
  return redactar(texto, { enlace, minutos: String(VIGENCIA_ENLACE_RECUPERACION_MIN) });
}

/** El aviso de contraseña cambiada con el enlace. */
export function textoAvisoContrasenaCambiada(
  texto: TextoCorreo = textoOriginal('contrasena_cambiada'),
  empresa: ValoresAjustes<'empresa'> = valoresOriginales('empresa'),
): { asunto: string; texto: string } {
  return redactar(texto, contactoDe(empresa));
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

  constructor(
    @Inject(ENTORNO) private readonly entorno: Entorno,
    @Optional() @Inject(AjustesService) ajustes?: AjustesService,
    @Optional() @Inject(PRISMA) private readonly bd?: Pick<ClientePrisma, 'emailSent'>,
  ) {
    this.transporte = crearTransporteSmtp(entorno);
    this.ajustes = ajustes ?? CORREOS_ORIGINALES;
  }

  private readonly ajustes: FuenteCorreos;

  async enviarAvisoContrasena(destino: string): Promise<void> {
    const [{ texto }, empresa] = await Promise.all([
      this.ajustes.leerCorreo('contrasena_creada'),
      this.ajustes.leer('empresa'),
    ]);
    return this.enviar(
      'CONTRASENA_CLIENTE',
      'contrasena_creada',
      destino,
      textoAvisoContrasena(texto, empresa),
    );
  }

  async enviarEnlaceRecuperacion(destino: string, enlace: string): Promise<void> {
    const { texto } = await this.ajustes.leerCorreo('enlace_recuperacion');
    return this.enviar(
      'RECUPERACION',
      'enlace_recuperacion',
      destino,
      textoEnlaceRecuperacion(enlace, texto),
    );
  }

  async enviarAvisoContrasenaCambiada(destino: string): Promise<void> {
    const [{ texto }, empresa] = await Promise.all([
      this.ajustes.leerCorreo('contrasena_cambiada'),
      this.ajustes.leer('empresa'),
    ]);
    return this.enviar(
      'CONTRASENA_CLIENTE',
      'contrasena_cambiada',
      destino,
      textoAvisoContrasenaCambiada(texto, empresa),
    );
  }

  private async enviar(
    tipo: TipoCorreo,
    id: IdCorreo,
    destino: string,
    { asunto, texto }: { asunto: string; texto: string },
  ) {
    // El del enlace siempre sale solo al cliente: `destinosVigentes` no le admite a nadie más.
    const destinos = repartirDestinos([destino], await this.ajustes.leerDestinos(id));
    await enviarYAnotar(this.bd, tipo, contarDestinos(destinos), () =>
      this.transporte.sendMail({
        from: this.entorno.CORREO_REMITENTE,
        to: destinos.para,
        ...(destinos.cc.length > 0 ? { cc: destinos.cc } : {}),
        ...(destinos.cco.length > 0 ? { bcc: destinos.cco } : {}),
        subject: asunto,
        text: texto,
      }),
    );
  }

  onApplicationShutdown() {
    this.transporte.close();
  }
}
