import { Inject, Injectable, type OnApplicationShutdown, Optional } from '@nestjs/common';
import type { ClientePrisma } from '@interoffice/db';
import { enviarYAnotar } from '../comun/registro-correos.js';
import { ENTORNO, PRISMA } from '../configuracion.js';
import type { Entorno } from '../entorno.js';
import { crearTransporteSmtp } from '../identificacion/correo.js';

/** Correos de la cuenta del admin (docs/11 etapa 7). */
export interface CorreoAdmin {
  /** El código para confirmar el correo nuevo, enviado a ese correo. Falla si el SMTP no lo acepta. */
  enviarCodigoCorreoNuevo(destino: string, codigo: string, minutos: number): Promise<void>;
  /** Aviso al correo anterior: la cuenta ya entra con otro (enmascarado). */
  enviarAvisoCorreoCambiado(destino: string, nuevoEnmascarado: string): Promise<void>;
  enviarAvisoAppCambiada(destino: string): Promise<void>;
}

/** `CorreoAdmin`: SMTP en la app; uno en memoria en las pruebas. */
export const CORREO_ADMIN = Symbol('CORREO_ADMIN');

export function textoCodigoCorreoNuevo(
  codigo: string,
  minutos: number,
): { asunto: string; texto: string } {
  return {
    asunto: 'Código para confirmar su correo del panel de Interoffice',
    texto: [
      'Pidieron que este correo sea el de una cuenta del panel administrativo de Comercializadora Interoffice.',
      '',
      `Código: ${codigo}`,
      '',
      `Escríbalo en «Mi cuenta» del panel. Sirve durante ${minutos} minutos. No lo comparta.`,
      '',
      'Si no lo pidió usted, ignore este correo: no cambia nada.',
    ].join('\n'),
  };
}

export function textoAvisoCorreoCambiado(nuevoEnmascarado: string): {
  asunto: string;
  texto: string;
} {
  return {
    asunto: 'Su cuenta del panel de Interoffice cambió de correo',
    texto: [
      `Su cuenta del panel administrativo de Comercializadora Interoffice ahora entra con el correo ${nuevoEnmascarado}.`,
      '',
      'Si fue usted, no tiene que hacer nada.',
      'Si no fue usted, avise de inmediato a quien administra el servidor: pueden haber entrado a su cuenta.',
    ].join('\n'),
  };
}

export function textoAvisoAppCambiada(): { asunto: string; texto: string } {
  return {
    asunto: 'Su cuenta del panel de Interoffice cambió de app autenticadora',
    texto: [
      'Su cuenta del panel administrativo de Comercializadora Interoffice ahora pide los códigos de otra app autenticadora. Las demás sesiones abiertas se cerraron.',
      '',
      'Si fue usted, no tiene que hacer nada.',
      'Si no fue usted, avise de inmediato a quien administra el servidor: pueden haber entrado a su cuenta.',
    ].join('\n'),
  };
}

@Injectable()
export class CorreoAdminSmtp implements CorreoAdmin, OnApplicationShutdown {
  private readonly transporte;

  constructor(
    @Inject(ENTORNO) private readonly entorno: Entorno,
    @Optional() @Inject(PRISMA) private readonly bd?: Pick<ClientePrisma, 'emailSent'>,
  ) {
    this.transporte = crearTransporteSmtp(entorno);
  }

  enviarCodigoCorreoNuevo(destino: string, codigo: string, minutos: number) {
    return this.enviar(destino, textoCodigoCorreoNuevo(codigo, minutos));
  }

  enviarAvisoCorreoCambiado(destino: string, nuevoEnmascarado: string) {
    return this.enviar(destino, textoAvisoCorreoCambiado(nuevoEnmascarado));
  }

  enviarAvisoAppCambiada(destino: string) {
    return this.enviar(destino, textoAvisoAppCambiada());
  }

  private async enviar(destino: string, { asunto, texto }: { asunto: string; texto: string }) {
    await enviarYAnotar(this.bd, 'CUENTA_ADMIN', 1, () =>
      this.transporte.sendMail({
        from: this.entorno.CORREO_REMITENTE,
        to: destino,
        subject: asunto,
        text: texto,
      }),
    );
  }

  onApplicationShutdown() {
    this.transporte.close();
  }
}
