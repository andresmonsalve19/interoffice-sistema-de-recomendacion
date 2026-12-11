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
