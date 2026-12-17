import type { Entorno } from './entorno.js';

/** Entorno de las pruebas: base inalcanzable a propósito y clave maestra en cero. */
export const ENTORNO_PRUEBA: Entorno = {
  NODE_ENV: 'test',
  API_PUERTO: 4000,
  PROXY_CONFIABLE: ['loopback', 'uniquelocal'],
  DATABASE_URL: 'postgres://u:p@127.0.0.1:1/x',
  MASTER_KEY: Buffer.alloc(32),
  MASTER_KEY_VERSION: 1,
  ADMIN_ORIGEN: 'https://admin.prueba.co',
  // Las pruebas que escriben imágenes usan una carpeta temporal propia.
  IMAGENES_DIR: '/ruta/inexistente/imagenes',
  IMPORTACIONES_DIR: '/ruta/inexistente/importaciones',
  WEB_ORIGEN: 'https://www.prueba.co',
  TURNSTILE_SECRET: '1x0000000000000000000000000000000AA',
  SMTP_URL: 'smtp://127.0.0.1:1',
  SMTP_EXIGE_TLS: true,
  CORREO_REMITENTE: 'no-responder@prueba.co',
  EVALUADOR_ACTIVO: null,
  OPTIMIZADOR_COMENTARIOS: null,
  MEMORIA_DESDE_CONVERSACION: null,
  DOMINIOS_CORREO_EMPRESA: null,
  // Sin Cloudflare Access: las pruebas del admin no traen su JWT (access.test.ts lo prueba).
  ACCESS: undefined,
  ACCESS_MONITOREO: undefined,
};
