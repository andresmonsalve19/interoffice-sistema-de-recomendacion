export { comprobarBaseDeDatos, type EstadoBaseDeDatos } from './salud.js';
export { crearClientePrisma, type ClientePrisma, type OpcionesCliente } from './cliente.js';
// Tipos de los modelos, enums y utilidades de Prisma (Prisma.*) generados desde el esquema.
export * from './generated/prisma/enums.js';
export type * from './generated/prisma/models.js';
export { Prisma } from './generated/prisma/client.js';
export {
  claveProducto,
  clavePaquete,
  normalizarCodigo,
  normalizarEspacios,
  slug,
} from './normalizacion.js';
export {
  buscarProductosCercanos,
  DIMENSIONES_EMBEDDING,
  embeddingsPendientes,
  guardarEmbedding,
  hashDeEmbedding,
  LIMITE_MAXIMO_BUSQUEDA,
  literalDeVector,
  textoParaEmbedding,
  type ConsultasEmbeddings,
  type EmbeddingPendiente,
  type ProductoCercano,
  type ProductoParaEmbedding,
} from './embeddings.js';
export {
  buscarCasosCercanos,
  insertarCaso,
  LIMITE_MAXIMO_CASOS,
  type CasoCercano,
  type CasoNuevo,
  type ConsultasCasos,
} from './casos.js';
