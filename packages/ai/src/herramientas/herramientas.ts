import { citarPolitica } from '@interoffice/shared';
import { tool, type Tool } from 'ai';
import {
  entradaAgregarACotizacion,
  entradaBuscarProductos,
  entradaCompatibilidadPartes,
  entradaDisponibilidad,
  entradaObtenerProducto,
  entradaPoliticas,
  entradaPrecioParaCliente,
  type CitaPolitica,
  type Disponibilidad,
  type EntradaAgregarACotizacion,
  type EntradaBuscarProductos,
  type EntradaCompatibilidadPartes,
  type EntradaDisponibilidad,
  type EntradaObtenerProducto,
  type EntradaPoliticas,
  type EntradaPrecioParaCliente,
  type FichaProducto,
  type ImplementacionHerramientas,
  type PrecioDeHerramienta,
  type ResultadoBusqueda,
  type ResultadoCarrito,
  type ResultadoCompatibilidad,
} from './esquemas.js';

/**
 * Las herramientas del asesor como `tool()` del AI SDK (tarea 5.2, ADR-017). El servidor las crea
 * para cada conversación con una implementación que ya tiene atada la sesión; el modelo solo
 * elige la herramienta y sus argumentos, y los esquemas estrictos rechazan cualquier otro.
 */

export const NOMBRES_HERRAMIENTAS = [
  'buscar_productos',
  'obtener_producto',
  'precio_para_cliente',
  'disponibilidad',
  'compatibilidad_partes',
  'politicas',
  'agregar_a_cotizacion',
] as const;
export type NombreHerramienta = (typeof NOMBRES_HERRAMIENTAS)[number];

export type CodigoErrorHerramienta =
  | 'NO_ENCONTRADO'
  | 'ENTRADA_INVALIDA'
  | 'NO_DISPONIBLE'
  /** La sesión del cliente se cerró o cambió de lista durante la conversación. */
  | 'SESION_VENCIDA'
  /** El turno ya usó todas las llamadas a herramientas o delegaciones que admite. */
  | 'LIMITE';

/** Lo que vuelve al modelo cuando una herramienta no puede responder. */
export type ErrorParaModelo = {
  error: { codigo: CodigoErrorHerramienta; mensaje: string };
};

/**
 * Error que la implementación lanza para que el modelo lo vea tal cual. Cualquier otro error se
 * reemplaza por NO_DISPONIBLE: los de Prisma o del proveedor traen consultas, tablas o claves
 * que no deben llegar al modelo (ni, por él, al cliente).
 */
export class ErrorDeHerramienta extends Error {
  override readonly name = 'ErrorDeHerramienta';
  constructor(
    readonly codigo: CodigoErrorHerramienta,
    mensaje: string,
  ) {
    super(mensaje);
  }
}

export interface FallaDeHerramienta {
  herramienta: NombreHerramienta;
  /** El error original, para el log del servidor. Nunca va al modelo. */
  error: unknown;
}

export interface OpcionesHerramientas {
  /**
   * Si el resultado de `precio_para_cliente` trae el valor (docs/04 §4: «opcional y
   * configurable»). Por defecto no: trae solo si el ítem tiene precio, y la web pide el valor a
   * `/api/cliente/precios` (con sus límites y su log, docs/03 §16). Así el valor no está en el
   * resultado ni, por lo tanto, en un historial rearmado sin las herramientas (ADR-017).
   */
  preciosVisiblesAlModelo?: boolean;
  /** Para registrar la falla en el servidor (sin la entrada, que puede traer datos del cliente). */
  alFallar?: (falla: FallaDeHerramienta) => void;
}

const MENSAJE_NO_DISPONIBLE =
  'La herramienta no está disponible en este momento. No inventes el dato: ofrece el contacto ' +
  'de comercial.';

function errorParaModelo(codigo: CodigoErrorHerramienta, mensaje: string): ErrorParaModelo {
  return { error: { codigo, mensaje } };
}

/** Lo que devuelve `precio_para_cliente` cuando el valor no debe estar en el resultado. */
export type PreciosSinValor = {
  precios: { id: string; tipo: PrecioDeHerramienta['tipo']; tienePrecio: boolean }[];
  nota: string;
};

/** Lo que el modelo ve de los precios cuando no debe ver el valor. */
export function preciosSinValor(precios: readonly PrecioDeHerramienta[]): PreciosSinValor {
  return {
    precios: precios.map(({ id, tipo, precioSinIva }) => ({
      id,
      tipo,
      tienePrecio: precioSinIva !== null,
    })),
    nota:
      'El cliente ve el precio de su lista en la tarjeta del producto. No escribas valores; ' +
      'si un ítem no tiene precio, ofrece el contacto de comercial.',
  };
}

/** Cada herramienta con su entrada y lo que devuelve (o el error para el modelo). */
export type HerramientasAsesor = {
  buscar_productos: Tool<EntradaBuscarProductos, ResultadoBusqueda | ErrorParaModelo>;
  obtener_producto: Tool<EntradaObtenerProducto, FichaProducto | ErrorParaModelo>;
  precio_para_cliente: Tool<
    EntradaPrecioParaCliente,
    PrecioDeHerramienta[] | PreciosSinValor | ErrorParaModelo
  >;
  disponibilidad: Tool<EntradaDisponibilidad, Disponibilidad[] | ErrorParaModelo>;
  compatibilidad_partes: Tool<
    EntradaCompatibilidadPartes,
    ResultadoCompatibilidad | ErrorParaModelo
  >;
  politicas: Tool<EntradaPoliticas, CitaPolitica | ErrorParaModelo>;
  agregar_a_cotizacion: Tool<EntradaAgregarACotizacion, ResultadoCarrito | ErrorParaModelo>;
};

export function crearHerramientas(
  impl: ImplementacionHerramientas,
  opciones: OpcionesHerramientas = {},
): HerramientasAsesor {
  /** Ejecuta y convierte cualquier falla en un resultado que el modelo puede leer. */
  async function ejecutar<T>(
    herramienta: NombreHerramienta,
    llamada: () => Promise<T>,
  ): Promise<T | ErrorParaModelo> {
    try {
      return await llamada();
    } catch (error) {
      if (error instanceof ErrorDeHerramienta) return errorParaModelo(error.codigo, error.message);
      opciones.alFallar?.({ herramienta, error });
      return errorParaModelo('NO_DISPONIBLE', MENSAJE_NO_DISPONIBLE);
    }
  }

  return {
    buscar_productos: tool({
      description:
        'Busca en el catálogo de Interoffice por texto (nombre, código, referencia o necesidad), ' +
        'categoría, tipo y características. Devuelve productos sin precio. Úsala antes de ' +
        'recomendar: solo existen los productos que devuelve.',
      inputSchema: entradaBuscarProductos,
      execute: (entrada) => ejecutar('buscar_productos', () => impl.buscarProductos(entrada)),
    }),

    obtener_producto: tool({
      description:
        'Ficha completa de un producto por su id: descripción, características, imágenes, ' +
        'variantes del mismo modelo y paquetes de los que forma parte. Sin precio.',
      inputSchema: entradaObtenerProducto,
      execute: (entrada) =>
        ejecutar('obtener_producto', async () => {
          const ficha = await impl.obtenerProducto(entrada);
          if (!ficha)
            throw new ErrorDeHerramienta('NO_ENCONTRADO', 'No hay un producto con ese id.');
          return ficha;
        }),
    }),

    precio_para_cliente: tool({
      description:
        'Precios de productos o paquetes en la lista del cliente de esta conversación (la pone ' +
        'el servidor). Llámala para mostrar el precio en la tarjeta; nunca escribas un precio.',
      inputSchema: entradaPrecioParaCliente,
      // Sin el valor en el resultado mismo (no solo en lo que ve el modelo): el resultado se
      // guarda y viaja a la web, y un historial rearmado sin `tools` lo pasaría crudo al modelo.
      execute: (entrada) =>
        ejecutar('precio_para_cliente', async () => {
          const precios = await impl.precioParaCliente(entrada);
          return opciones.preciosVisiblesAlModelo ? precios : preciosSinValor(precios);
        }),
    }),

    disponibilidad: tool({
      description:
        'Estado de inventario de productos o paquetes: DISPONIBLE, AGOTADO, PROXIMAMENTE (con ' +
        'fecha si la hay) o NO_APLICA. Nunca prometas una fecha de entrega.',
      inputSchema: entradaDisponibilidad,
      execute: (entrada) => ejecutar('disponibilidad', () => impl.disponibilidad(entrada)),
    }),

    compatibilidad_partes: tool({
      description:
        'Partes compatibles con un producto, productos en los que sirve una parte, o si una ' +
        'parte sirve en un producto. Solo compatibilidades verificadas; lo demás no está ' +
        'confirmado y lo confirma comercial.',
      inputSchema: entradaCompatibilidadPartes,
      execute: (entrada) =>
        ejecutar('compatibilidad_partes', () => impl.compatibilidadPartes(entrada)),
    }),

    politicas: tool({
      description:
        'Texto literal de las condiciones comerciales (horario, compras, entrega, despachos, ' +
        'pagos), la garantía o las advertencias de uso. Cítalo tal cual, con su fuente.',
      inputSchema: entradaPoliticas,
      execute: (entrada) =>
        ejecutar('politicas', () => {
          const cita = citarPolitica(entrada.tema, entrada.subtema);
          if (!cita) {
            throw new ErrorDeHerramienta('ENTRADA_INVALIDA', 'Ese subtema no es de ese tema.');
          }
          return Promise.resolve(cita);
        }),
    }),

    agregar_a_cotizacion: tool({
      description:
        'Pone un producto o un paquete en el carrito de cotización con la cantidad indicada ' +
        '(reemplaza la anterior; 0 lo quita). Solo se cotiza lo disponible y con precio en la ' +
        'lista del cliente. Devuelve el carrito sin precios.',
      inputSchema: entradaAgregarACotizacion,
      execute: (entrada) =>
        ejecutar('agregar_a_cotizacion', () => impl.agregarACotizacion(entrada)),
    }),
  };
}
