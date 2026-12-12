import { type DynamicModule, Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { ENTORNO } from '../configuracion.js';
import type { Entorno } from '../entorno.js';
import { CorreoSmtp, type EnviadorCorreo } from './correo.js';
import { Huellas } from './huellas.js';
import { IdentificacionController } from './identificacion.controller.js';
import { IdentificacionService } from './identificacion.service.js';
import { Limitador } from './limitador.js';
import { CORREO, HUELLAS, TIEMPO_MINIMO, TURNSTILE } from './tokens.js';
import { TurnstileCloudflare, type VerificadorTurnstile } from './turnstile.js';

/** Tiempo mínimo de respuesta de identificar, registrarse y el código (docs/03 §2). */
export const TIEMPO_MINIMO_MS = 400;

/** Lo que las pruebas reemplazan: sin Cloudflare, sin SMTP y sin esperas. */
export interface OpcionesIdentificacion {
  turnstile?: VerificadorTurnstile;
  correo?: EnviadorCorreo;
  tiempoMinimoMs?: number;
}

/** Identificación del cliente (tarea 3.6). Requiere `PRISMA`, `ENTORNO` y `RELOJ` globales. */
@Module({})
export class IdentificacionModule {
  static con(opciones: OpcionesIdentificacion = {}): DynamicModule {
    return {
      module: IdentificacionModule,
      imports: [AuditoriaModule],
      controllers: [IdentificacionController],
      providers: [
        IdentificacionService,
        Limitador,
        {
          provide: HUELLAS,
          useFactory: (entorno: Entorno) => new Huellas(entorno.MASTER_KEY),
          inject: [ENTORNO],
        },
        opciones.turnstile
          ? { provide: TURNSTILE, useValue: opciones.turnstile }
          : { provide: TURNSTILE, useClass: TurnstileCloudflare },
        opciones.correo
          ? { provide: CORREO, useValue: opciones.correo }
          : { provide: CORREO, useClass: CorreoSmtp },
        { provide: TIEMPO_MINIMO, useValue: opciones.tiempoMinimoMs ?? TIEMPO_MINIMO_MS },
      ],
      exports: [IdentificacionService],
    };
  }
}
