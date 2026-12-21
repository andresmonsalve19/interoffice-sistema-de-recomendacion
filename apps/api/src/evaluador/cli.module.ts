import { type DynamicModule, Module } from '@nestjs/common';
import { AjustesModule } from '../ajustes/ajustes.module.js';
import { ConfiguracionModule } from '../app.module.js';
import { type Entorno, leerEntorno } from '../entorno.js';
import { IaModule } from '../ia/ia.module.js';
import { EvaluadorModule } from './evaluador.module.js';

/** Lo que levanta la consola del evaluador (`cli.ts`); aparte, para probar que arranca. */
@Module({})
export class EvaluadorCliModule {
  static con(entorno: Entorno = leerEntorno()): DynamicModule {
    return {
      module: EvaluadorCliModule,
      imports: [
        ConfiguracionModule.con(entorno),
        IaModule.con(),
        // Sin el intervalo: solo la pasada que se pidió.
        EvaluadorModule.con({ intervaloMs: null }),
        AjustesModule,
      ],
    };
  }
}
