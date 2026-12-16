import { Module } from '@nestjs/common';
import { ENTORNO } from '../configuracion.js';
import type { Entorno } from '../entorno.js';
import { Huellas } from '../identificacion/huellas.js';
import { Limitador } from '../identificacion/limitador.js';
import { HUELLAS } from '../identificacion/tokens.js';
import { MemoriaModule } from '../memoria/memoria.module.js';
import { PreciosModule } from '../precios/precios.module.js';
import { SesionClienteModule } from '../sesion-cliente/sesion-cliente.module.js';
import { ChatController } from './chat/chat.controller.js';
import { ChatService } from './chat/chat.service.js';
import { CarritoService } from './herramientas/carrito.service.js';
import { CatalogoAsesorService } from './herramientas/catalogo-asesor.service.js';
import { HerramientasAsesorService } from './herramientas/herramientas-asesor.service.js';
import { HistorialController } from './historial/historial.controller.js';
import { HistorialService } from './historial/historial.service.js';
import { RetroalimentacionController } from './retroalimentacion/retroalimentacion.controller.js';
import { RetroalimentacionService } from './retroalimentacion/retroalimentacion.service.js';
import { TarjetasController } from './tarjetas/tarjetas.controller.js';
import { TarjetasService } from './tarjetas/tarjetas.service.js';

/**
 * El asesor del cliente (fase 5): sus herramientas (tarea 5.2), el chat con sus límites (5.3),
 * las tarjetas de producto de la web (6.2), la calificación de las respuestas (6.4), la memoria
 * de casos que el chat usa como ejemplos (7.5) y las conversaciones guardadas (ADR-037).
 * Requiere `PRISMA`, `ENTORNO` y `RELOJ` globales y el `IaModule` (global) de la app, del que usa
 * solo el gateway.
 */
@Module({
  imports: [PreciosModule, SesionClienteModule, MemoriaModule],
  controllers: [
    ChatController,
    TarjetasController,
    RetroalimentacionController,
    HistorialController,
  ],
  providers: [
    CatalogoAsesorService,
    CarritoService,
    HerramientasAsesorService,
    ChatService,
    TarjetasService,
    RetroalimentacionService,
    HistorialService,
    Limitador,
    {
      provide: HUELLAS,
      useFactory: (entorno: Entorno) => new Huellas(entorno.MASTER_KEY),
      inject: [ENTORNO],
    },
  ],
  exports: [HerramientasAsesorService, CarritoService, ChatService],
})
export class AsesorModule {}
