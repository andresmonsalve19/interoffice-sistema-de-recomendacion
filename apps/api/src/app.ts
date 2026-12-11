import 'reflect-metadata';
import type { DynamicModule, Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module.js';
import { FiltroErrores } from './comun/errores.js';
import {
  type DestinoDeRegistro,
  opcionesDeRegistro,
  RegistroNest,
  rutaSinConsulta,
} from './comun/registro.js';
import type { Entorno } from './entorno.js';

/** Crea la aplicación sin escuchar (la usan main.ts y las pruebas). */
export function crearApp(entorno: Entorno): Promise<NestFastifyApplication> {
  return crearAppCon(AppModule.con(entorno), entorno);
}

/**
 * Arma Fastify y Nest con lo común a toda la API (logs, errores, cabeceras) alrededor de un
 * módulo raíz. Las pruebas lo usan con módulos propios.
 */
export async function crearAppCon(
  modulo: Type | DynamicModule,
  entorno: Entorno,
  destinoDeRegistro?: DestinoDeRegistro,
): Promise<NestFastifyApplication> {
  const adaptador = new FastifyAdapter({
    ...opcionesDeRegistro(entorno, destinoDeRegistro),
    // Detrás de Caddy (red interna de Docker): solo se confía en IP locales o privadas.
    // Caddy, a su vez, solo acepta X-Forwarded-For de los rangos de Cloudflare.
    trustProxy: ['loopback', 'uniquelocal'],
    bodyLimit: 1024 * 1024,
  });
  const fastify = adaptador.getInstance();

  fastify.addHook('onRequest', (peticion, respuesta, listo) => {
    // Para soporte: el id permite encontrar la solicitud en los logs.
    respuesta.header('x-request-id', peticion.id);
    // Las respuestas llevan precios y datos de clientes: nadie las guarda en caché.
    respuesta.header('cache-control', 'no-store');
    listo();
  });
  fastify.addHook('onResponse', (peticion, respuesta, listo) => {
    const ruta = rutaSinConsulta(peticion.url);
    // El healthcheck corre cada pocos segundos: solo se registra cuando falla.
    if (!(ruta === '/api/health' && respuesta.statusCode < 400)) {
      peticion.log.info(
        {
          metodo: peticion.method,
          ruta,
          estado: respuesta.statusCode,
          ms: Math.round(respuesta.elapsedTime),
        },
        'Solicitud atendida',
      );
    }
    listo();
  });

  const app = await NestFactory.create<NestFastifyApplication>(modulo, adaptador, {
    bufferLogs: true,
  });
  app.useLogger(new RegistroNest(fastify.log));
  // Nest pasa por este filtro también los errores de Fastify (JSON mal formado, cuerpo muy
  // grande, tipo no admitido) y las rutas que no existen.
  app.useGlobalFilters(new FiltroErrores());
  // La API solo responde JSON: no carga nada ni se deja enmarcar.
  app.useSecurityHeaders({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { 'default-src': ["'none'"], 'frame-ancestors': ["'none'"] },
    },
    xFrameOptions: { action: 'deny' },
  });
  app.enableShutdownHooks();
  return app;
}
