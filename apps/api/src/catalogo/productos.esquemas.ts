import { EstadoProducto, TipoProducto } from '@interoffice/db';
import { LARGO_MAXIMO_NOTA_STOCK, PRECIO_MAXIMO, STOCK_MAXIMO } from '@interoffice/shared';
import { z } from 'zod';
import {
  conAlgunCampo,
  texto,
  textoLargo,
  textoOpcional,
  textoPosiblementeVacio,
  uuid,
} from '../comun/esquemas.js';
import { booleanoQuery, camposPaginacion, textoBusqueda } from '../comun/paginacion.js';

/**
 * Características del catálogo (`Product.atributos`). Las mismas claves que arma el seed y que
 * lee el texto del embedding (`@interoffice/db`, embeddings.ts); una clave desconocida es 400.
 */
export const esquemaAtributos = z.strictObject({
  caracteristicas: z.array(texto(200)).max(30).optional(),
  mecanismo: texto(40).optional(),
  brazo: texto(100).optional(),
  mecanismosDelModelo: z.array(texto(40)).max(20).optional(),
  brazosDelModelo: z.array(texto(100)).max(20).optional(),
  catalogo: z
    .strictObject({ seccion: textoPosiblementeVacio(100), pagina: textoPosiblementeVacio(20) })
    .optional(),
});

const fecha = z.iso.date();

/** Estado de inventario coherente con el stock: las mismas reglas que los CHECK de la BD. */
function reglasInventario(
  valor: { estado: EstadoProducto; stock: number | null },
  ctx: z.RefinementCtx,
) {
  const { estado, stock } = valor;
  const problema =
    estado === 'NO_APLICA'
      ? stock !== null && 'Un producto sin inventario (NO_APLICA) no lleva stock.'
      : stock === null
        ? 'Falta el stock.'
        : estado === 'AGOTADO' && stock !== 0
          ? 'Un producto agotado tiene stock 0.'
          : estado === 'DISPONIBLE' &&
            stock === 0 &&
            'Un producto disponible tiene stock mayor que 0.';
  if (problema) ctx.addIssue({ code: 'custom', path: ['stock'], message: problema });
}

const camposInventario = {
  estado: z.enum(EstadoProducto),
  stock: z.number().int().min(0).max(STOCK_MAXIMO).nullable(),
  disponibleDesde: fecha.nullable().optional(),
  notaStock: textoOpcional(LARGO_MAXIMO_NOTA_STOCK).optional(),
};

const camposCatalogo = {
  /** Vacío o nulo = sin código (adicionales, context/12 A3). */
  codigo: textoOpcional(50),
  referencia: texto(150),
  nombre: texto(200),
  familia: textoOpcional(100),
  alias: z.array(texto(100)).max(20),
  tipo: z.enum(TipoProducto),
  categoriaId: uuid(),
  descripcion: textoLargo(2000),
  atributos: esquemaAtributos,
  /** Visible para clientes e IA. */
  activo: z.boolean(),
};

/** Precios del producto en varias listas a la vez: una lista una sola vez. */
const preciosPorLista = z
  .array(
    z.strictObject({
      listaId: uuid(),
      /** COP sin IVA. */
      precio: z.number().int().min(1).max(PRECIO_MAXIMO),
    }),
  )
  .max(50)
  .refine((precios) => new Set(precios.map((p) => p.listaId)).size === precios.length, {
    message: 'Cada lista va una sola vez.',
  });

export const esquemaProductoNuevo = z
  .strictObject({
    /** Precios con que nace (diálogo «Nuevo producto»); cada uno queda en la auditoría. */
    precios: preciosPorLista.default([]),
    ...camposCatalogo,
    codigo: camposCatalogo.codigo.default(null),
    familia: camposCatalogo.familia.default(null),
    alias: camposCatalogo.alias.default([]),
    atributos: camposCatalogo.atributos.default({}),
    activo: camposCatalogo.activo.default(true),
    ...camposInventario,
  })
  .superRefine(reglasInventario);

/** Edición del catálogo. El inventario cambia por su propia ruta, que deja el movimiento. */
export const esquemaProductoEdicion = conAlgunCampo(
  z.strictObject(
    Object.fromEntries(
      Object.entries(camposCatalogo).map(([campo, esquema]) => [campo, esquema.optional()]),
    ) as { [K in keyof typeof camposCatalogo]: z.ZodOptional<(typeof camposCatalogo)[K]> },
  ),
);

export const esquemaInventario = z
  .strictObject({
    ...camposInventario,
    /** Queda en el movimiento de stock; opcional (context/12 B24). */
    motivo: textoOpcional(200).optional(),
  })
  .superRefine(reglasInventario);

export const esquemaFiltroProductos = z.strictObject({
  ...camposPaginacion,
  /** Busca en código, referencia, nombre y modelo. */
  q: textoBusqueda,
  categoriaId: uuid().optional(),
  tipo: z.enum(TipoProducto).optional(),
  estado: z.enum(EstadoProducto).optional(),
  activo: booleanoQuery.optional(),
});

export const esquemaFiltroMovimientos = z.strictObject(camposPaginacion);

/** «Cambiar precios» de la ficha: todas las listas juntas, o ninguna. */
export const esquemaPreciosProducto = z.strictObject({ precios: preciosPorLista.min(1) });

export type ProductoNuevo = z.output<typeof esquemaProductoNuevo>;
export type ProductoEdicion = z.output<typeof esquemaProductoEdicion>;
export type Inventario = z.output<typeof esquemaInventario>;
export type FiltroProductos = z.output<typeof esquemaFiltroProductos>;
export type PreciosProducto = z.output<typeof esquemaPreciosProducto>;
