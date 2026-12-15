/**
 * Copia las fotos del catálogo ficticio (context/catalogo/imagenes) a la carpeta de imágenes
 * de la API, donde las busca la ruta pública de la web (tarea 6.2). El seed guarda rutas
 * `catalogo/imagenes/...`, relativas a `IMAGENES_DIR`.
 *
 * Uso:  pnpm db:imagenes [carpeta]   (por defecto IMAGENES_DIR o apps/api/uploads/imagenes)
 *
 * Con Docker, primero la carpeta de destino (si `catalogo` no existe, `docker cp` copiaría
 * el contenido de `imagenes` en ella y las rutas quedarían sin el tramo `imagenes`):
 *   docker compose -f infra/compose.dev.yml --env-file .env exec api mkdir -p /data/uploads/imagenes/catalogo
 *   docker compose -f infra/compose.dev.yml --env-file .env cp context/catalogo/imagenes \
 *     api:/data/uploads/imagenes/catalogo/
 */
import { cp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = new URL('../../../', import.meta.url);
const envRaiz = new URL('.env', RAIZ);
if (existsSync(envRaiz)) process.loadEnvFile(envRaiz);

const origen = fileURLToPath(new URL('context/catalogo/imagenes', RAIZ));
const carpeta =
  process.argv[2] ??
  process.env['IMAGENES_DIR'] ??
  fileURLToPath(new URL('apps/api/uploads/imagenes', RAIZ));
const destino = join(carpeta, 'catalogo', 'imagenes');

await cp(origen, destino, { recursive: true, force: true });
console.info(`Fotos del catálogo copiadas a ${destino}`);
