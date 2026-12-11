import { type DynamicModule, Global, Module } from '@nestjs/common';
import type { Entorno } from './entorno.js';
import { URL_BASE_DE_DATOS } from './salud/salud.service.js';
import { SaludModule } from './salud/salud.module.js';

@Global()
@Module({})
class ConfiguracionModule {
  static con(entorno: Entorno): DynamicModule {
    return {
      module: ConfiguracionModule,
      providers: [{ provide: URL_BASE_DE_DATOS, useValue: entorno.DATABASE_URL }],
      exports: [URL_BASE_DE_DATOS],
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
