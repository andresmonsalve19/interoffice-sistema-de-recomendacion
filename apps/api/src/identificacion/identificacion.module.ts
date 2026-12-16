import { type DynamicModule, Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { SesionClienteModule } from '../sesion-cliente/sesion-cliente.module.js';
import { TIEMPO_MINIMO_RESPUESTA_MS } from '../comun/tiempo-minimo.js';
import { ENTORNO } from '../configuracion.js';
import type { Entorno } from '../entorno.js';
import {
  PwnedPasswords,
  VERIFICADOR_FILTRADAS,
  type VerificadorFiltradas,
} from '../auth-admin/contrasena-segura.js';
import {
  ContrasenaClienteController,
  ContrasenaClienteService,
} from './contrasena-cliente.controller.js';
import { CorreoSmtp, type EnviadorCorreo } from './correo.js';
import { Huellas } from './huellas.js';
import { IdentificacionController } from './identificacion.controller.js';
import { IdentificacionService } from './identificacion.service.js';
import { Limitador } from './limitador.js';
import { CORREO, HUELLAS, TIEMPO_MINIMO, TURNSTILE } from './tokens.js';
import { TurnstileCloudflare, type VerificadorTurnstile } from './turnstile.js';

/** Lo que las pruebas reemplazan: sin Cloudflare, sin SMTP, sin Pwned Passwords y sin esperas. */
export interface OpcionesIdentificacion {
  turnstile?: VerificadorTurnstile;
  correo?: EnviadorCorreo;
  filtradas?: VerificadorFiltradas;
  tiempoMinimoMs?: number;
}

/** Identificación del cliente (tarea 3.6; contraseña, ADR-036). Requiere `PRISMA`, `ENTORNO` y `RELOJ` globales. */
@Module({})
export class IdentificacionModule {
  static con(opciones: OpcionesIdentificacion = {}): DynamicModule {
    return {
      module: IdentificacionModule,
      imports: [AuditoriaModule, SesionClienteModule],
      controllers: [IdentificacionController, ContrasenaClienteController],
      providers: [
        IdentificacionService,
        ContrasenaClienteService,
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
        opciones.filtradas
          ? { provide: VERIFICADOR_FILTRADAS, useValue: opciones.filtradas }
          : { provide: VERIFICADOR_FILTRADAS, useClass: PwnedPasswords },
        { provide: TIEMPO_MINIMO, useValue: opciones.tiempoMinimoMs ?? TIEMPO_MINIMO_RESPUESTA_MS },
      ],
      exports: [IdentificacionService],
    };
  }
}
