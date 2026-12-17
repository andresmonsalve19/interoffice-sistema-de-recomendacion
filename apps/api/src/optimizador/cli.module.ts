import { type DynamicModule, Module } from '@nestjs/common';
import { AjustesModule } from '../ajustes/ajustes.module.js';
import { AsesorModule } from '../asesor/asesor.module.js';
import { ConfiguracionModule } from '../app.module.js';
import type { Entorno } from '../entorno.js';
import { IaModule } from '../ia/ia.module.js';
import { OptimizadorModule } from './optimizador.module.js';

/** Lo que levanta la consola del optimizador (`cli.ts`); aparte, para probar que arranca. */
@Module({})
export class OptimizadorCliModule {
  static con(entorno: Entorno): DynamicModule {
    return {
      module: OptimizadorCliModule,
      // Sin el resto de la app: ni pg-boss, ni rutas, ni correo.
      imports: [
        ConfiguracionModule.con(entorno),
        IaModule.con(),
        AsesorModule,
        OptimizadorModule,
        AjustesModule,
      ],
    };
  }
}
