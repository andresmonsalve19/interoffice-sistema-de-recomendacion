import { type DynamicModule, Module } from '@nestjs/common';
import { crearGeneradorOpenAI } from '@interoffice/ai';
import { PreciosModule } from '../precios/precios.module.js';
import { CarritoService } from './herramientas/carrito.service.js';
import {
  CatalogoAsesorService,
  FABRICA_EMBEDDINGS,
  type FabricaEmbeddings,
} from './herramientas/catalogo-asesor.service.js';
import { HerramientasAsesorService } from './herramientas/herramientas-asesor.service.js';

export interface OpcionesAsesor {
  /** Otro generador de embeddings para las búsquedas (las pruebas no llaman a OpenAI). */
  fabricaEmbeddings?: FabricaEmbeddings;
}

/** Tiempo máximo del embedding de una búsqueda: si tarda más, se busca solo por palabras. */
const TIEMPO_EMBEDDING_CONSULTA_MS = 4_000;

/**
 * El asesor del cliente (fase 5): por ahora sus herramientas (tarea 5.2). Requiere `PRISMA`,
 * `ENTORNO` y `RELOJ` globales y el `IaModule` (global) de la app.
 */
@Module({})
export class AsesorModule {
  static con(opciones: OpcionesAsesor = {}): DynamicModule {
    return {
      module: AsesorModule,
      imports: [PreciosModule],
      providers: [
        CatalogoAsesorService,
        CarritoService,
        HerramientasAsesorService,
        {
          provide: FABRICA_EMBEDDINGS,
          useValue:
            opciones.fabricaEmbeddings ??
            ((clave: string) =>
              crearGeneradorOpenAI({ clave, tiempoMaximoMs: TIEMPO_EMBEDDING_CONSULTA_MS })),
        },
      ],
      exports: [HerramientasAsesorService, CarritoService],
    };
  }
}
