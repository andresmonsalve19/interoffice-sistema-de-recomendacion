import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { ClientePrisma } from '@interoffice/db';
import { TIEMPO_MINIMO_RESPUESTA_MS } from '../comun/tiempo-minimo.js';
import { ENTORNO, PRISMA, RELOJ, type Reloj } from '../configuracion.js';
import type { Entorno } from '../entorno.js';
import { Huellas } from '../identificacion/huellas.js';
import { Limitador } from '../identificacion/limitador.js';
import { TurnstileCloudflare, type VerificadorTurnstile } from '../identificacion/turnstile.js';
import { AuthAdminController } from './auth-admin.controller.js';
import { AjustesService } from '../ajustes/ajustes.service.js';
import {
  AuthAdminService,
  FUENTE_POLITICA,
  type FuentePolitica,
  POLITICA_ORIGINAL,
} from './auth-admin.service.js';
import {
  PwnedPasswords,
  VERIFICADOR_FILTRADAS,
  type VerificadorFiltradas,
} from './contrasena-segura.js';
import { CORREO_ADMIN, type CorreoAdmin, CorreoAdminSmtp } from './correo-admin.js';
import { CuentaController } from './cuenta.controller.js';
import { CuentaService } from './cuenta.service.js';
import { GuardiaAdmin } from './guardia.js';
import {
  LIMITES_LOGIN,
  type LimitesLogin,
  TIEMPO_MINIMO_LOGIN,
  TURNSTILE_LOGIN,
} from './limites.js';

/** Lo que las pruebas reemplazan: sin PostgreSQL para los límites, sin Cloudflare, sin esperas. */
export interface OpcionesAuthAdmin {
  limites?: LimitesLogin;
  turnstile?: VerificadorTurnstile;
  /** Sin Pwned Passwords: las pruebas no salen a internet. */
  filtradas?: VerificadorFiltradas;
  tiempoMinimoMs?: number;
  /** Sin SMTP: las pruebas guardan los correos de la cuenta en memoria. */
  correo?: CorreoAdmin;
}

/**
 * Autenticación del admin. Recibe el proveedor del repositorio (`REPOSITORIO_AUTH`): Prisma en
 * la app y uno en memoria en las pruebas de HTTP. Requiere `ENTORNO`, `RELOJ` y, si no se da
 * otro limitador, `PRISMA` globales.
 */
@Module({})
export class AuthAdminModule {
  static con(repositorio: Provider, opciones: OpcionesAuthAdmin = {}): DynamicModule {
    return {
      module: AuthAdminModule,
      controllers: [AuthAdminController, CuentaController],
      providers: [
        repositorio,
        AuthAdminService,
        CuentaService,
        {
          // La seguridad del panel de Configuración (ADR-042); sin ajustes (pruebas de HTTP),
          // los originales.
          provide: FUENTE_POLITICA,
          useFactory: (ajustes: AjustesService | undefined): FuentePolitica => ({
            async leer() {
              if (!ajustes) return POLITICA_ORIGINAL;
              const s = await ajustes.leer('seguridad');
              return {
                inactividadMs: s.minutosSinUso * 60_000,
                vigenciaMaximaMs: s.horasMaximas * 3_600_000,
                reautenticacionMs: s.minutosReautenticacion * 60_000,
                pendienteMs: s.minutosCodigoApp * 60_000,
                bloqueo: { umbral: s.intentosBloqueo, minutos: s.minutosPrimerBloqueo },
              };
            },
          }),
          inject: [{ token: AjustesService, optional: true }],
        },
        opciones.correo
          ? { provide: CORREO_ADMIN, useValue: opciones.correo }
          : { provide: CORREO_ADMIN, useClass: CorreoAdminSmtp },
        opciones.limites
          ? { provide: LIMITES_LOGIN, useValue: opciones.limites }
          : {
              provide: LIMITES_LOGIN,
              useFactory: (bd: ClientePrisma, reloj: Reloj, entorno: Entorno) =>
                new Limitador(bd, reloj, new Huellas(entorno.MASTER_KEY)),
              inject: [PRISMA, RELOJ, ENTORNO],
            },
        opciones.turnstile
          ? { provide: TURNSTILE_LOGIN, useValue: opciones.turnstile }
          : { provide: TURNSTILE_LOGIN, useClass: TurnstileCloudflare },
        opciones.filtradas
          ? { provide: VERIFICADOR_FILTRADAS, useValue: opciones.filtradas }
          : { provide: VERIFICADOR_FILTRADAS, useClass: PwnedPasswords },
        {
          provide: TIEMPO_MINIMO_LOGIN,
          useValue: opciones.tiempoMinimoMs ?? TIEMPO_MINIMO_RESPUESTA_MS,
        },
        // Global: toda ruta bajo /admin-api pasa por la guardia, se declare o no.
        { provide: APP_GUARD, useClass: GuardiaAdmin },
      ],
      exports: [AuthAdminService],
    };
  }
}
