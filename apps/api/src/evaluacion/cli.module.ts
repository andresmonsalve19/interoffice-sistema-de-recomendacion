import { type DynamicModule, Module } from '@nestjs/common';
import { AjustesModule } from '../ajustes/ajustes.module.js';
import { AsesorModule } from '../asesor/asesor.module.js';
import { ConfiguracionModule } from '../app.module.js';
import { type Entorno, leerEntorno } from '../entorno.js';
import { IaModule } from '../ia/ia.module.js';
import { EvaluacionModule } from './evaluacion.module.js';

/** Lo que levanta la consola del set dorado (`cli.ts`); aparte, para probar que arranca. */
@Module({})
export class EvaluacionCliModule {
  static con(entorno: Entorno = leerEntorno()): DynamicModule {
    return {
      module: EvaluacionCliModule,
      // Sin el resto de la app: ni pg-boss, ni rutas, ni correo.
      // AjustesModule: el carrito, el chat y la sesión del cliente leen Configuración.
      imports: [
        ConfiguracionModule.con(entorno),
        AjustesModule,
        IaModule.con(),
        AsesorModule,
        EvaluacionModule,
      ],
    };
  }
}
