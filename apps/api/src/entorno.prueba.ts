import type { Entorno } from './entorno.js';

/** Entorno de las pruebas: base inalcanzable a propósito y clave maestra en cero. */
export const ENTORNO_PRUEBA: Entorno = {
  NODE_ENV: 'test',
  API_PUERTO: 4000,
  DATABASE_URL: 'postgres://u:p@127.0.0.1:1/x',
  MASTER_KEY: Buffer.alloc(32),
  MASTER_KEY_VERSION: 1,
  ADMIN_ORIGEN: 'https://admin.prueba.co',
  // Las pruebas que escriben imágenes usan una carpeta temporal propia.
  IMAGENES_DIR: '/ruta/inexistente/imagenes',
  IMPORTACIONES_DIR: '/ruta/inexistente/importaciones',
};
