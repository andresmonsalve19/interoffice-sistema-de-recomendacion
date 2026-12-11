import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module.js';
import type { Entorno } from './entorno.js';

/** Crea la aplicación sin escuchar (la usan main.ts y las pruebas). */
export async function crearApp(entorno: Entorno): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.con(entorno),
    new FastifyAdapter({
      // Detrás de Caddy (red interna de Docker): solo se confía en IP locales o privadas.
      // Caddy, a su vez, solo acepta X-Forwarded-For de los rangos de Cloudflare.
      trustProxy: ['loopback', 'uniquelocal'],
      bodyLimit: 1024 * 1024,
    }),
    { logger: entorno.NODE_ENV === 'test' ? false : ['error', 'warn', 'log'] },
  );
  app.enableShutdownHooks();
  return app;
}
