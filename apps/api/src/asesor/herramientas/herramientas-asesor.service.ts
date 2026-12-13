import { Injectable, Logger } from '@nestjs/common';
import {
  crearHerramientas,
  type FallaDeHerramienta,
  type HerramientasAsesor,
  type ImplementacionHerramientas,
} from '@interoffice/ai';
import { PreciosClienteService } from '../../precios/precios-cliente.service.js';
import type { SesionValidada } from '../../sesion-cliente/sesion-cliente.service.js';
import { CarritoService } from './carrito.service.js';
import { CatalogoAsesorService } from './catalogo-asesor.service.js';

/**
 * Arma las herramientas del asesor para una conversación (tarea 5.2, ADR-017). La sesión ya
 * validada queda en el cierre: ninguna herramienta recibe la lista, el cliente ni la sesión del
 * modelo, y los precios salen solo de la lista de esa sesión (CLAUDE.md regla 4).
 */
@Injectable()
export class HerramientasAsesorService {
  private readonly registro = new Logger(HerramientasAsesorService.name);

  constructor(
    private readonly catalogo: CatalogoAsesorService,
    private readonly precios: PreciosClienteService,
    private readonly carrito: CarritoService,
  ) {}

  /** Lo que ejecuta cada herramienta, con la sesión atada. */
  implementacion(sesion: SesionValidada): ImplementacionHerramientas {
    return {
      buscarProductos: (entrada) => this.catalogo.buscar(entrada),
      obtenerProducto: ({ id }) => this.catalogo.ficha(id),
      precioParaCliente: ({ ids }) => this.precios.paraSesion(sesion, ids),
      disponibilidad: ({ ids }) => this.catalogo.disponibilidad(ids),
      compatibilidadPartes: (entrada) => this.catalogo.compatibilidad(entrada),
      agregarACotizacion: (entrada) => this.carrito.fijar(sesion, entrada),
    };
  }

  /**
   * Las herramientas para `generateText`/`streamText`. Los precios no le llegan al modelo: los
   * muestra la web desde el resultado estructurado (ADR-017).
   */
  paraSesion(sesion: SesionValidada): HerramientasAsesor {
    return crearHerramientas(this.implementacion(sesion), {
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
