import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  crearHerramientas,
  ErrorDeHerramienta,
  type FallaDeHerramienta,
  type HerramientasAsesor,
  type ImplementacionHerramientas,
} from '@interoffice/ai';
import type { ContextoEmbedding } from '../../ia/gateway.service.js';
import { PreciosClienteService } from '../../precios/precios-cliente.service.js';
import {
  SesionClienteService,
  type SesionValidada,
} from '../../sesion-cliente/sesion-cliente.service.js';
import { CarritoService, MENSAJE_SESION_VENCIDA } from './carrito.service.js';
import { CatalogoAsesorService } from './catalogo-asesor.service.js';

/** Los ids se buscan en minúsculas, como los guarda la BD (`z.uuid()` acepta mayúsculas). */
const minusculas = (id: string) => id.toLowerCase();

/**
 * Arma las herramientas del asesor para una respuesta (tarea 5.2, ADR-017). La sesión validada
 * queda en el cierre: ninguna herramienta recibe la lista, el cliente ni la sesión del modelo,
 * y los precios salen solo de la lista de esa sesión (CLAUDE.md regla 4).
 */
@Injectable()
export class HerramientasAsesorService {
  private readonly registro = new Logger(HerramientasAsesorService.name);

  constructor(
    @Inject(CatalogoAsesorService) private readonly catalogo: CatalogoAsesorService,
    @Inject(PreciosClienteService) private readonly precios: PreciosClienteService,
    @Inject(CarritoService) private readonly carrito: CarritoService,
    @Inject(SesionClienteService) private readonly sesiones: SesionClienteService,
  ) {}

  /** Para que `armar_cotizacion` revise que cada id sea de la referencia que nombra. */
  productosPorId(ids: readonly string[]) {
    return this.catalogo.identificar(ids.map(minusculas));
  }

  /** Para que `armar_cotizacion` corrija un id por el del producto con esa referencia exacta. */
  productosPorReferencia(referencias: readonly string[]) {
    return this.catalogo.porReferencia(referencias);
  }

  /**
   * Lo que ejecuta cada herramienta, con la sesión atada. Antes de leer precios o escribir en
   * el carrito vuelve a revisar la sesión en la BD (ADR-011): el admin pudo cerrarla o cambiarle
   * la lista mientras el modelo respondía.
   */
  implementacion(sesion: SesionValidada, contexto: ContextoEmbedding): ImplementacionHerramientas {
    const vigente = async () => {
      const actual = await this.sesiones.sigueVigente(sesion);
      if (!actual) throw new ErrorDeHerramienta('SESION_VENCIDA', MENSAJE_SESION_VENCIDA);
      return actual;
    };
    return {
      buscarProductos: (entrada) => this.catalogo.buscar(entrada, contexto),
      obtenerProducto: ({ id }) => this.catalogo.ficha(minusculas(id)),
      precioParaCliente: async ({ ids }) =>
        this.precios.paraSesion(await vigente(), ids.map(minusculas)),
      disponibilidad: ({ ids }) => this.catalogo.disponibilidad(ids.map(minusculas)),
      compatibilidadPartes: ({ productoId, parteId }) =>
        this.catalogo.compatibilidad({
          ...(productoId === undefined ? {} : { productoId: minusculas(productoId) }),
          ...(parteId === undefined ? {} : { parteId: minusculas(parteId) }),
        }),
      agregarACotizacion: async ({ productoId, paqueteId, cantidad }) =>
        this.carrito.fijar(
          await vigente(),
          {
            ...(productoId === undefined ? {} : { productoId: minusculas(productoId) }),
            ...(paqueteId === undefined ? {} : { paqueteId: minusculas(paqueteId) }),
            cantidad,
          },
          'ASESOR',
          'fijar',
          contexto.conversacionId ?? undefined,
        ),
    };
  }

  /**
   * Las herramientas para `generateText`/`streamText`. **Se crean en cada solicitud** con la
   * sesión recién validada por la guardia, y nunca se guardan entre solicitudes ni por
   * conversación. El resultado de `precio_para_cliente` no trae el valor: la web lo pide a
   * `/api/cliente/precios`, con sus límites y su log (docs/03 §16, ADR-017). Los embeddings de
   * las búsquedas se cargan al asesor y a la conversación de `contexto` (tarea 5.5).
   */
  paraSesion(sesion: SesionValidada, contexto: ContextoEmbedding): HerramientasAsesor {
    return crearHerramientas(this.implementacion(sesion, contexto), {
      preciosVisiblesAlModelo: false,
      alFallar: (falla) => this.registrarFalla(falla),
    });
  }

  /** Solo el nombre de la herramienta y el tipo del error: el mensaje puede traer datos. */
  private registrarFalla({ herramienta, error }: FallaDeHerramienta) {
    this.registro.error({
      evento: 'ia.herramienta_fallo',
      herramienta,
      error: error instanceof Error ? error.name : 'desconocido',
    });
  }
}
