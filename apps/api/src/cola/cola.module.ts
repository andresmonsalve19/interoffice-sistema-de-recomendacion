import { type DynamicModule, Global, Module, type Provider } from '@nestjs/common';
import { ENCOLADOR, type Encolador, EncoladorPgBoss } from './cola.js';

/**
 * El encolador de pg-boss, uno para toda la API: la importación masiva (3.5) y el envío de la
 * cotización (6.3) comparten la conexión. Las pruebas pasan otro (`con(encolador)`).
 */
@Global()
@Module({})
export class ColaModule {
  static con(encolador?: Encolador): DynamicModule {
    const proveedor: Provider =
      encolador === undefined
        ? { provide: ENCOLADOR, useClass: EncoladorPgBoss }
        : { provide: ENCOLADOR, useValue: encolador };
    return { module: ColaModule, providers: [proveedor], exports: [ENCOLADOR] };
  }
}
