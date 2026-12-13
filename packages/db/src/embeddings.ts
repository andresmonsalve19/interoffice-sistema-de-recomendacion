import { createHash } from 'node:crypto';
import type { ClientePrisma } from './cliente.js';

/**
 * Embeddings de los productos (tarea 2.6, ADR-005). Prisma no maneja el tipo `vector`: aquí van
 * las consultas en SQL, siempre con parámetros. Este módulo no llama al proveedor de IA (eso es
 * `@interoffice/ai`); el worker une las dos partes.
 */

/** Lo que usan estas funciones: el cliente o una transacción (`prisma.$transaction`). */
export type ConsultasEmbeddings = Pick<ClientePrisma, 'product' | '$executeRaw' | '$queryRaw'>;

/** Las de la columna `vector(1536)` de la migración `embeddings_productos`. */
export const DIMENSIONES_EMBEDDING = 1536;

/** Lo que entra en el texto del embedding. Sin precio, stock ni estado: cambian a diario. */
export interface ProductoParaEmbedding {
  nombre: string;
  referencia: string;
  familia: string | null;
  alias: readonly string[];
  tipo: string;
  categoria: string;
  descripcion: string;
  /** El JSON de `Product.atributos` (lo arma el seed o la importación; se lee con cuidado). */
  atributos: unknown;
}

/** Atributos que describen el producto, en el orden en que se escriben. */
const ATRIBUTOS_DE_TEXTO = [
  ['caracteristicas', 'Características'],
  ['mecanismo', 'Mecanismo'],
  ['brazo', 'Brazo'],
  ['mecanismosDelModelo', 'Mecanismos del modelo'],
  ['brazosDelModelo', 'Brazos del modelo'],
] as const;

/**
 * Texto del producto para el embedding: nombre, referencia, tipo, categoría, modelo y alias,
 * descripción de la lista y características del catálogo. No lleva el código (no describe el
 * producto) ni datos que cambian a diario, para no recalcular sin necesidad.
 */
export function textoParaEmbedding(producto: ProductoParaEmbedding): string {
  const lineas = [producto.nombre];
  if (producto.referencia !== producto.nombre) lineas.push(`Referencia: ${producto.referencia}.`);
  lineas.push(`Tipo: ${producto.tipo}. Categoría: ${producto.categoria}.`);
  const modelos = sinRepetir([producto.familia, ...producto.alias]).filter(
    (m) => m !== producto.nombre,
  );
  if (modelos.length > 0) lineas.push(`Modelo: ${modelos.join(', ')}.`);
  lineas.push(producto.descripcion);

  const atributos = esObjeto(producto.atributos) ? producto.atributos : {};
  const seccion = esObjeto(atributos['catalogo']) ? atributos['catalogo']['seccion'] : undefined;
  if (typeof seccion === 'string' && seccion.trim()) {
    lineas.push(`Sección del catálogo: ${seccion}.`);
  }
  for (const [clave, titulo] of ATRIBUTOS_DE_TEXTO) {
    const valores = textos(atributos[clave]);
    if (valores.length > 0) lineas.push(`${titulo}: ${valores.join('; ')}.`);
  }
  return lineas
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/** SHA-256 del modelo y del texto: si no cambia ninguno, el embedding guardado sigue al día. */
export function hashDeEmbedding(modelo: string, texto: string): string {
  return createHash('sha256').update(`${modelo}\n${texto}`, 'utf8').digest('hex');
}

export interface EmbeddingPendiente {
  productId: string;
  texto: string;
  hash: string;
}

/**
 * Productos sin embedding o con uno viejo (otro texto u otro modelo). Incluye los inactivos: si se
 * reactivan, ya tienen el suyo; la búsqueda los filtra.
 */
export async function embeddingsPendientes(
  prisma: ConsultasEmbeddings,
  modelo: string,
): Promise<EmbeddingPendiente[]> {
  const productos = await prisma.product.findMany({
    select: {
      id: true,
      nombre: true,
      referencia: true,
      familia: true,
      alias: true,
      tipo: true,
      descripcion: true,
      atributos: true,
      categoria: { select: { nombre: true } },
      embedding: { select: { hashTexto: true } },
    },
    orderBy: { id: 'asc' },
  });
  const pendientes: EmbeddingPendiente[] = [];
  for (const p of productos) {
    const texto = textoParaEmbedding({ ...p, categoria: p.categoria.nombre });
    const hash = hashDeEmbedding(modelo, texto);
    if (p.embedding?.hashTexto !== hash) pendientes.push({ productId: p.id, texto, hash });
  }
  return pendientes;
}

/** Guarda (o reemplaza) el embedding de un producto. */
export async function guardarEmbedding(
  prisma: ConsultasEmbeddings,
  datos: { productId: string; modelo: string; hash: string; vector: readonly number[] },
): Promise<void> {
  const vector = literalDeVector(datos.vector);
  await prisma.$executeRaw`
    INSERT INTO "ProductEmbedding" ("productId", "modelo", "hashTexto", "vector", "updatedAt")
    VALUES (${datos.productId}::uuid, ${datos.modelo}, ${datos.hash}, ${vector}::vector, now())
    ON CONFLICT ("productId") DO UPDATE SET
      "modelo" = EXCLUDED."modelo",
      "hashTexto" = EXCLUDED."hashTexto",
      "vector" = EXCLUDED."vector",
      "updatedAt" = now()`;
}

export interface ProductoCercano {
  productId: string;
  /** El código no es único solo (CLAUDE.md, regla 7): con la referencia identifica el producto. */
  codigo: string | null;
  referencia: string;
  nombre: string;
  /** Distancia coseno: 0 es idéntico, 2 es opuesto. */
  distancia: number;
}

export const LIMITE_MAXIMO_BUSQUEDA = 50;

/**
 * Productos activos más cercanos a un vector, con embeddings del mismo modelo. Sin precio: el
 * precio sale siempre de la lista de la sesión (CLAUDE.md, regla 4). Búsqueda exacta, sin índice
 * (ADR-005).
 */
export async function buscarProductosCercanos(
  prisma: ConsultasEmbeddings,
  vector: readonly number[],
  opciones: {
    modelo: string;
    limite?: number;
    /**
     * Solo entre estos productos (los que ya pasaron los filtros de la búsqueda): con un filtro
     * estrecho, los vecinos de todo el catálogo quedarían fuera.
     */
    soloIds?: readonly string[];
  },
): Promise<ProductoCercano[]> {
  const limite = opciones.limite ?? 10;
  if (!Number.isInteger(limite) || limite < 1 || limite > LIMITE_MAXIMO_BUSQUEDA) {
    throw new RangeError(`El límite debe ser un entero entre 1 y ${LIMITE_MAXIMO_BUSQUEDA}.`);
  }
  const consulta = literalDeVector(vector);
  if (opciones.soloIds?.length === 0) return [];
  const soloIds = opciones.soloIds ? [...opciones.soloIds] : null;
  return prisma.$queryRaw<ProductoCercano[]>`
    SELECT p."id" AS "productId", p."codigo", p."referencia", p."nombre",
           (e."vector" <=> ${consulta}::vector)::float8 AS "distancia"
    FROM "ProductEmbedding" e
    JOIN "Product" p ON p."id" = e."productId"
    WHERE p."activo" AND e."modelo" = ${opciones.modelo}
      AND (${soloIds}::uuid[] IS NULL OR p."id" = ANY(${soloIds}::uuid[]))
    ORDER BY e."vector" <=> ${consulta}::vector, p."id"
    LIMIT ${limite}`;
}

/** "[0.1,0.2,…]" para `::vector`, con las dimensiones de la columna y solo números finitos. */
export function literalDeVector(vector: readonly number[]): string {
  if (vector.length !== DIMENSIONES_EMBEDDING) {
    throw new RangeError(
      `El vector tiene ${vector.length} dimensiones y la columna ${DIMENSIONES_EMBEDDING}.`,
    );
  }
  if (!vector.every((x) => typeof x === 'number' && Number.isFinite(x))) {
    throw new RangeError('El vector tiene valores que no son números finitos.');
  }
  return `[${vector.join(',')}]`;
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor);
}

/** Un texto o una lista de textos, sin vacíos. */
function textos(valor: unknown): string[] {
  const lista = Array.isArray(valor) ? valor : [valor];
  return lista.filter((v): v is string => typeof v === 'string' && v.trim() !== '');
}

function sinRepetir(valores: readonly (string | null)[]): string[] {
  return [...new Set(valores.filter((v): v is string => !!v && v.trim() !== ''))];
}
