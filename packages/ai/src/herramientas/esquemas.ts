import {
  SUBTEMAS_POLITICA,
  TEMAS_POLITICA,
  type CitaPolitica,
  type SubtemaPolitica,
} from '@interoffice/shared';
import { z } from 'zod';

/**
 * Entradas y salidas de las herramientas del asesor (tarea 5.2, docs/04 §4, ADR-017).
 *
 * Las entradas son objetos **estrictos**: una clave que no está en el esquema (`lista`,
 * `priceListId`, `clienteId`…) hace fallar la llamada antes de ejecutarla. Ninguna lleva la lista
 * de precios, el cliente ni la sesión: el servidor los ata al crear las herramientas de cada
 * conversación (CLAUDE.md regla 4).
 */

/** Los tipos del catálogo (`TipoProducto` de la BD). */
export const TIPOS_PRODUCTO = ['SILLA', 'PARTE', 'KIT', 'TAPIZADO', 'ADICIONAL'] as const;
export type TipoProducto = (typeof TIPOS_PRODUCTO)[number];

/** Los estados de inventario (`EstadoProducto` de la BD, context/09). */
export type EstadoProducto = 'DISPONIBLE' | 'AGOTADO' | 'PROXIMAMENTE' | 'NO_APLICA';

/** Topes de cada herramienta: acotan lo que vuelve al modelo (tokens) y la carga de la BD. */
export const LIMITES_HERRAMIENTAS = {
  /** Largo del texto de búsqueda (una consulta, no un documento). */
  largoTexto: 200,
  /** Palabras de características para filtrar. */
  atributos: 5,
  largoAtributo: 40,
  /** Resultados de una búsqueda: por defecto y como máximo. */
  resultadosPorDefecto: 8,
  resultadosMaximos: 15,
  /** Ids por consulta de precios o de disponibilidad. */
  ids: 20,
  /** Unidades de una línea del carrito (0 la quita). */
  cantidadMaxima: 9_999,
} as const;

const id = z.uuid({ error: 'Debe ser un id de la búsqueda (UUID).' });

export const entradaBuscarProductos = z.strictObject({
  // Sin `min(1)`: los modelos suelen mandar "" en un campo opcional; vacío es "sin filtro".
  texto: z
    .string()
    .trim()
    .max(LIMITES_HERRAMIENTAS.largoTexto)
    .optional()
    .describe('Lo que busca el cliente, en sus palabras o con código o referencia.'),
  categoria: z
    .string()
    .trim()
    .max(60)
    .optional()
    .describe(
      'Slug de la categoría, p. ej. "sillas-gerentes" o "rodachinas-y-deslizadores". Si no ' +
        'existe, el error trae las categorías válidas.',
    ),
  tipo: z.enum(TIPOS_PRODUCTO).optional(),
  atributos: z
    .array(z.string().trim().min(2).max(LIMITES_HERRAMIENTAS.largoAtributo))
    .max(LIMITES_HERRAMIENTAS.atributos)
    .optional()
    .describe('Palabras que deben estar en las características, p. ej. ["malla", "brazos fijos"].'),
  soloDisponibles: z
    .boolean()
    .optional()
    .describe(
      'Sin agotados ni próximos a llegar. Solo para buscar alternativas; no lo use cuando el ' +
        'cliente nombra una referencia o un código: debe saber si está agotado o por llegar.',
    ),
  limite: z.int().min(1).max(LIMITES_HERRAMIENTAS.resultadosMaximos).optional(),
});
export type EntradaBuscarProductos = z.infer<typeof entradaBuscarProductos>;

export const entradaObtenerProducto = z.strictObject({ id });
export type EntradaObtenerProducto = z.infer<typeof entradaObtenerProducto>;

const listaDeIds = z.strictObject({
  ids: z.array(id).min(1).max(LIMITES_HERRAMIENTAS.ids).describe('Ids de productos o paquetes.'),
});

export const entradaPrecioParaCliente = listaDeIds;
export type EntradaPrecioParaCliente = z.infer<typeof entradaPrecioParaCliente>;

export const entradaDisponibilidad = listaDeIds;
export type EntradaDisponibilidad = z.infer<typeof entradaDisponibilidad>;

export const entradaCompatibilidadPartes = z
  .strictObject({
    productoId: id.optional().describe('La silla o el kit: devuelve sus partes compatibles.'),
    parteId: id.optional().describe('La parte: devuelve los productos en los que sirve.'),
  })
  .refine((e) => e.productoId !== undefined || e.parteId !== undefined, {
    error: 'Indique productoId, parteId o los dos.',
  });
export type EntradaCompatibilidadPartes = z.infer<typeof entradaCompatibilidadPartes>;

const TODOS_LOS_SUBTEMAS = [...new Set(Object.values(SUBTEMAS_POLITICA).flat())] as [
  SubtemaPolitica,
  ...SubtemaPolitica[],
];

export const entradaPoliticas = z.strictObject({
  tema: z.enum(TEMAS_POLITICA),
  subtema: z
    .enum(TODOS_LOS_SUBTEMAS)
    .optional()
    .describe(
      `Opcional. CONDICIONES: ${SUBTEMAS_POLITICA.CONDICIONES.join(', ')}. ` +
        `GARANTIA: ${SUBTEMAS_POLITICA.GARANTIA.join(', ')}. ADVERTENCIAS no tiene.`,
    ),
});
export type EntradaPoliticas = z.infer<typeof entradaPoliticas>;

export const entradaAgregarACotizacion = z
  .strictObject({
    productoId: id.optional(),
    paqueteId: id.optional(),
    cantidad: z
      .int()
      .min(0)
      .max(LIMITES_HERRAMIENTAS.cantidadMaxima)
      .describe('Unidades que quedan en el carrito (reemplaza las anteriores). 0 lo quita.'),
  })
  .refine((e) => (e.productoId === undefined) !== (e.paqueteId === undefined), {
    error: 'Indique productoId o paqueteId, uno solo.',
  });
export type EntradaAgregarACotizacion = z.infer<typeof entradaAgregarACotizacion>;

// ─── Salidas ───────────────────────────────────────────────────────────────────────────────────

export interface Imagen {
  /** Ruta relativa al almacenamiento de imágenes; la web arma la URL. */
  ruta: string;
  alt: string;
}

/** Un producto en una lista (búsqueda, variantes, compatibilidades). Sin precio ni stock. */
export interface ProductoResumen {
  id: string;
  codigo: string | null;
  referencia: string;
  nombre: string;
  tipo: TipoProducto;
  categoria: string;
  familia: string | null;
  estado: EstadoProducto;
  /** Las primeras características del catálogo. */
  caracteristicas: string[];
  imagen: Imagen | null;
  /**
   * Solo en la búsqueda: los paquetes vigentes que lo traen (p. ej. el par DER + IZQ). Lo que
   * se vende como paquete se cotiza con su id.
   */
  paquetes?: { id: string; nombre: string }[];
}

export interface ResultadoBusqueda {
  productos: ProductoResumen[];
  /** `false` si no se buscó por significado: sin texto o sin el servicio (solo palabras o filtros). */
  semantica: boolean;
  /**
   * Solo si el texto es exactamente el código o la referencia de varios productos: el cliente
   * elige uno antes de cotizar (los códigos duplicados de context/07).
   */
  mismoCodigo?: { ids: string[]; aviso: string };
  /** El único producto cuyo código o referencia es exactamente el texto buscado. */
  exacto?: { id: string; referencia: string };
  /** Si ningún producto tenía todos los atributos pedidos: se buscó sin ellos. */
  sinAtributos?: string;
}

export interface PaqueteDeProducto {
  id: string;
  nombre: string;
  items: { id: string; referencia: string; nombre: string }[];
}

export interface FichaProducto extends Omit<ProductoResumen, 'imagen'> {
  descripcion: string;
  mecanismo: string | null;
  brazo: string | null;
  /** Fecha de llegada, solo si está PROXIMAMENTE y la fecha no ha pasado (context/12 B18, B19). */
  disponibleDesde: string | null;
  imagenes: Imagen[];
  /** Otras combinaciones del mismo modelo (`familia`). */
  variantes: Pick<ProductoResumen, 'id' | 'referencia' | 'nombre' | 'estado'>[];
  /** Los paquetes de precio de los que forma parte. */
  paquetes: PaqueteDeProducto[];
}

/** El precio de la lista de la sesión, en COP sin IVA (lo lee la implementación). */
export type PrecioDeHerramienta = {
  id: string;
  tipo: 'producto' | 'paquete';
  precioSinIva: number | null;
};

export interface Disponibilidad {
  id: string;
  tipo: 'producto' | 'paquete';
  estado: EstadoProducto;
  disponibleDesde: string | null;
}

export type ProductoBreve = Pick<
  ProductoResumen,
  'id' | 'referencia' | 'nombre' | 'tipo' | 'categoria' | 'estado'
>;

export interface ResultadoCompatibilidad {
  /** Con `productoId`: sus partes compatibles verificadas. */
  partes?: ProductoBreve[];
  /** Con `parteId`: los productos verificados en los que sirve. */
  productos?: ProductoBreve[];
  /**
   * Con los dos: `true` si está verificada; `null` si no está confirmada (no se dice que no).
   */
  compatible?: true | null;
}

export interface LineaCarrito {
  id: string;
  tipo: 'producto' | 'paquete';
  referencia: string;
  nombre: string;
  cantidad: number;
  /** Comercial la confirma antes de cotizar (ver `motivo`). */
  sujetaAConfirmacion: boolean;
  /**
   * Por qué está sujeta: se agotó o pasó a próximamente después de entrar (no se cotiza:
   * ofrezca una alternativa, context/09), o la cantidad pasa del inventario (no se dice cuánto
   * hay). `null` si no está sujeta.
   */
  motivo: MotivoLineaSujeta | null;
}

export type MotivoLineaSujeta = 'AGOTADO' | 'PROXIMAMENTE' | 'SOBRE_STOCK';

export type MotivoRechazoCarrito =
  'NO_EXISTE' | 'AGOTADO' | 'PROXIMAMENTE' | 'SIN_PRECIO' | 'CARRITO_LLENO';

export type ResultadoCarrito =
  | { ok: true; lineas: LineaCarrito[] }
  | {
      ok: false;
      motivo: MotivoRechazoCarrito;
      /** Con SIN_PRECIO: paquetes con precio que lo incluyen. */
      paquetes?: { id: string; nombre: string }[];
      /** Con PROXIMAMENTE: la fecha, si la hay y no ha pasado. */
      disponibleDesde?: string | null;
    };

export type { CitaPolitica };

/**
 * Lo que el servidor implementa para una conversación. Cada método ya tiene atada la sesión
 * (y con ella la lista de precios): ninguno la recibe del modelo.
 */
export interface ImplementacionHerramientas {
  buscarProductos: (entrada: EntradaBuscarProductos) => Promise<ResultadoBusqueda>;
  obtenerProducto: (entrada: EntradaObtenerProducto) => Promise<FichaProducto | null>;
  precioParaCliente: (entrada: EntradaPrecioParaCliente) => Promise<PrecioDeHerramienta[]>;
  disponibilidad: (entrada: EntradaDisponibilidad) => Promise<Disponibilidad[]>;
  compatibilidadPartes: (entrada: EntradaCompatibilidadPartes) => Promise<ResultadoCompatibilidad>;
  agregarACotizacion: (entrada: EntradaAgregarACotizacion) => Promise<ResultadoCarrito>;
}
