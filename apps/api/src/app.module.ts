import {
  type DynamicModule,
  Global,
  Inject,
  Injectable,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { type ClientePrisma, comprobarBaseDeDatos, crearClientePrisma } from '@interoffice/db';
import { AsesorModule } from './asesor/asesor.module.js';
import { AjustesModule } from './ajustes/ajustes.module.js';
import { AuditoriaModule } from './auditoria/auditoria.module.js';
import { AuthAdminModule, type OpcionesAuthAdmin } from './auth-admin/auth-admin.module.js';
import { CatalogoModule } from './catalogo/catalogo.module.js';
import { ColaModule } from './cola/cola.module.js';
import { CotizacionesModule } from './cotizaciones/cotizaciones.module.js';
import { SolicitudAsesorModule } from './solicitud-asesor/solicitud-asesor.module.js';
import { DatosTableroModule } from './datos-tablero/datos-tablero.module.js';
import { ClientesModule } from './clientes/clientes.module.js';
import { ConversacionesModule } from './conversaciones/conversaciones.module.js';
import { EvaluacionModule } from './evaluacion/evaluacion.module.js';
import { EvaluadorModule } from './evaluador/evaluador.module.js';
import type { OpcionesEvaluador } from './evaluador/evaluador.service.js';
import type { Encolador } from './cola/cola.js';
import { PanelModule } from './panel/panel.module.js';
import { GastoModule } from './gasto/gasto.module.js';
import { TableroModule } from './tablero/tablero.module.js';
import type { OpcionesGasto } from './gasto/gasto.service.js';
import type { OpcionesGateway } from './ia/gateway.service.js';
import type { OpcionesPresupuesto } from './ia/presupuesto.service.js';
import { IaModule } from './ia/ia.module.js';
import { MonitorIaModule } from './ia/monitor-ia.module.js';
import { ImportacionesModule } from './importaciones/importaciones.module.js';
import {
  IdentificacionModule,
  type OpcionesIdentificacion,
} from './identificacion/identificacion.module.js';
import { PreciosModule } from './precios/precios.module.js';
import { REPOSITORIO_AUTH } from './auth-admin/repositorio.js';
import { RepositorioAuthPrisma } from './auth-admin/repositorio-prisma.js';
import { ENTORNO, PRISMA, RELOJ, type Reloj } from './configuracion.js';
import type { Entorno } from './entorno.js';
import { COMPROBAR_BASE_DE_DATOS, type ComprobarBaseDeDatos } from './salud/salud.service.js';
import { SaludModule } from './salud/salud.module.js';

/** Cierra el pool de la BD al apagar (enableShutdownHooks en app.ts). */
@Injectable()
class CierreDeBaseDeDatos implements OnApplicationShutdown {
  constructor(@Inject(PRISMA) private readonly prisma: ClientePrisma) {}

  async onApplicationShutdown() {
    await this.prisma.$disconnect();
  }
}

/** PRISMA, ENTORNO, RELOJ y la comprobación de la BD, globales (también para los comandos). */
@Global()
@Module({})
export class ConfiguracionModule {
  static con(entorno: Entorno, prisma?: ClientePrisma): DynamicModule {
    const comprobar: ComprobarBaseDeDatos = () => comprobarBaseDeDatos(entorno.DATABASE_URL);
    const reloj: Reloj = () => Date.now();
    return {
      module: ConfiguracionModule,
      providers: [
        { provide: ENTORNO, useValue: entorno },
        { provide: RELOJ, useValue: reloj },
        { provide: COMPROBAR_BASE_DE_DATOS, useValue: comprobar },
        // El pool se conecta en la primera consulta: crear el cliente no abre conexiones.
        {
          provide: PRISMA,
          useFactory: () => prisma ?? crearClientePrisma(entorno.DATABASE_URL),
        },
        CierreDeBaseDeDatos,
      ],
      exports: [ENTORNO, RELOJ, COMPROBAR_BASE_DE_DATOS, PRISMA],
    };
  }
}

/** Opciones para las pruebas de punta a punta. */
export interface OpcionesApp {
  /** Otro cliente de la BD (p. ej. una transacción que se deshace al final de la prueba). */
  prisma?: ClientePrisma;
  /** Otro encolador (las pruebas no levantan pg-boss). */
  encolador?: Encolador;
  /** Turnstile, correo y tiempo mínimo de la identificación del cliente. */
  identificacion?: OpcionesIdentificacion;
  /** Turnstile y tiempo mínimo del login del admin. */
  authAdmin?: OpcionesAuthAdmin;
  /** Tiempos y hora del tablero de gasto. */
  gasto?: Partial<OpcionesGasto>;
  /** Modelos y embeddings simulados y esperas cortas del gateway de IA. */
  ia?: OpcionesGateway & { presupuesto?: Partial<OpcionesPresupuesto> };
  /** Tiempos y topes del evaluador asíncrono. */
  evaluador?: Partial<OpcionesEvaluador>;
}

@Module({})
export class AppModule {
  static con(entorno: Entorno, opciones: OpcionesApp = {}): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfiguracionModule.con(entorno, opciones.prisma),
        SaludModule,
        AuthAdminModule.con(
          {
            provide: REPOSITORIO_AUTH,
            useFactory: (prisma: ClientePrisma) => new RepositorioAuthPrisma(prisma),
            inject: [PRISMA],
          },
          opciones.authAdmin,
        ),
        AuditoriaModule,
        AjustesModule,
        CatalogoModule,
        PreciosModule,
        ClientesModule,
        ColaModule.con(opciones.encolador),
        ImportacionesModule,
        IaModule.con(opciones.ia),
        MonitorIaModule,
        AsesorModule,
        CotizacionesModule,
        DatosTableroModule,
        SolicitudAsesorModule,
        EvaluacionModule,
        EvaluadorModule.con(opciones.evaluador),
        GastoModule.con(opciones.gasto),
        TableroModule,
        PanelModule,
        ConversacionesModule,
        IdentificacionModule.con(opciones.identificacion),
      ],
    };
  }
}
