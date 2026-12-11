import { type DynamicModule, Global, Module } from '@nestjs/common';
import { comprobarBaseDeDatos } from '@interoffice/db';
import type { Entorno } from './entorno.js';
import {
  COMPROBAR_BASE_DE_DATOS,
  type ComprobarBaseDeDatos,
  RELOJ,
  type Reloj,
} from './salud/salud.service.js';
import { SaludModule } from './salud/salud.module.js';

@Global()
@Module({})
class ConfiguracionModule {
  static con(entorno: Entorno): DynamicModule {
    const comprobar: ComprobarBaseDeDatos = () => comprobarBaseDeDatos(entorno.DATABASE_URL);
    const reloj: Reloj = () => Date.now();
    return {
      module: ConfiguracionModule,
      providers: [
        { provide: COMPROBAR_BASE_DE_DATOS, useValue: comprobar },
        { provide: RELOJ, useValue: reloj },
      ],
      exports: [COMPROBAR_BASE_DE_DATOS, RELOJ],
    };
  }
}

@Module({})
export class AppModule {
  static con(entorno: Entorno): DynamicModule {
    return {
      module: AppModule,
      imports: [ConfiguracionModule.con(entorno), SaludModule],
    };
  }
}
