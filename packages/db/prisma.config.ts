/// <reference types="node" />
// Configuración del CLI de Prisma (migraciones, generate y seed).
// Las migraciones las ejecuta el rol DUEÑO de las tablas (MIGRATION_DATABASE_URL), nunca el rol
// de la aplicación, que solo tiene DML (infra/postgres/init/02-roles.sh).
import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// En desarrollo las variables viven en el .env de la raíz del monorepo; en CI y producción
// llegan por el entorno. Prisma 7 ya no carga .env por su cuenta.
const envRaiz = new URL('../../.env', import.meta.url);
if (existsSync(envRaiz)) process.loadEnvFile(envRaiz);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // `prisma generate` no necesita conexión: se deja vacío si no hay URL.
    url: process.env.MIGRATION_DATABASE_URL ?? '',
  },
});
