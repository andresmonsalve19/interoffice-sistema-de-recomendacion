import 'reflect-metadata';
import type { DynamicModule, Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule, type OpcionesApp } from './app.module.js';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { AuthAdminService } from './auth-admin/auth-admin.service.js';
import { verificarAcceso } from './auth-admin/guardia.js';
import { RUTA_SUBIDA_IMAGEN } from './catalogo/imagenes.controller.js';
import { MENSAJE_OCUPADO, TIPOS_IMAGEN, TOPE_IMAGEN } from './catalogo/imagen.js';
import { ErrorApi } from './comun/error-api.js';
import { FiltroErrores, responderError } from './comun/errores.js';
import { type DestinoDeRegistro, opcionesDeRegistro, RegistroNest } from './comun/registro.js';
import type { Entorno } from './entorno.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** El cuerpo quedó sin leer (error al recibir una imagen): no se reutiliza la conexión. */
    cerrarConexion?: boolean;
  }
}

/** Tope del cuerpo JSON. Una ruta que necesite más (p. ej. una carga) lo sube solo para ella. */
export const TOPE_CUERPO = 64 * 1024;

/** Rutas que reciben una imagen como cuerpo; en las demás, ese tipo es un 415 sin leerlo. */
const RUTAS_CON_IMAGEN = new Set([RUTA_SUBIDA_IMAGEN]);

/**
 * Imágenes que se leen a la vez en toda la API. Cada una retiene hasta 5 MB en memoria; la
 * cola de sharp (imagen.ts) solo cuenta las que ya se leyeron (auditoría de la 3.4).
 */
const MAX_LECTURAS_IMAGEN = 4;

/**
 * Tiempo máximo para recibir una solicitud completa. Sin él (el valor de Fastify), un envío a
 * un byte por segundo retiene la conexión y su memoria sin límite.
 */
export const TOPE_RECEPCION_MS = 60_000;

const demasiadoGrande = () => new ErrorApi(413, 'demasiado_grande', 'La imagen pesa más de 5 MB.');

/** Lee el cuerpo hasta `tope` bytes; si pasa, corta con 413 sin seguir leyendo. */
function leerCuerpo(flujo: NodeJS.ReadableStream, tope: number): Promise<Buffer> {
  return new Promise((resolver, rechazar) => {
    const partes: Buffer[] = [];
    let total = 0;
    flujo.on('data', (parte: Buffer) => {
      total += parte.length;
      if (total > tope) {
        flujo.removeAllListeners('data');
        flujo.pause();
        rechazar(demasiadoGrande());
        return;
      }
      partes.push(parte);
    });
    flujo.on('end', () => resolver(Buffer.concat(partes, total)));
    flujo.on('error', rechazar);
  });
}

/** La API solo responde JSON: no carga nada ni se deja enmarcar. */
const CSP = { 'default-src': ["'none'"], 'frame-ancestors': ["'none'"] };

/** Cabeceras propias de toda respuesta. */
function ponerCabeceras(peticion: FastifyRequest, respuesta: FastifyReply) {
  // Para soporte: el id permite encontrar la solicitud en los logs.
  respuesta.header('x-request-id', peticion.id);
  // Las respuestas llevan precios y datos de clientes: nadie las guarda en caché.
  respuesta.header('cache-control', 'no-store');
}

/**
 * Una línea por solicitud, con el patrón de la ruta (`/api/clientes/:id`) y no la URL
 * recibida: así no entra al log un dato del path ni el texto que mande un escáner.
 */
function registrarSolicitud(peticion: FastifyRequest, respuesta: FastifyReply) {
  const ruta = peticion.routeOptions.url ?? '(sin ruta)';
  // El healthcheck corre cada pocos segundos: solo se registra cuando falla.
  if (ruta === '/api/health' && respuesta.statusCode < 400) return;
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

/** Respuesta a una solicitud HTTP que ni siquiera se pudo leer (cabeceras rotas, etc.). */
const CUERPO_SOLICITUD_ROTA = JSON.stringify({
  error: 'solicitud_invalida',
  mensaje: 'No pudimos procesar la solicitud.',
});
const RESPUESTA_SOLICITUD_ROTA = [
  'HTTP/1.1 400 Bad Request',
  'Content-Type: application/json; charset=utf-8',
  `Content-Length: ${Buffer.byteLength(CUERPO_SOLICITUD_ROTA)}`,
  'Cache-Control: no-store',
  'X-Content-Type-Options: nosniff',
  'Connection: close',
  '',
  CUERPO_SOLICITUD_ROTA,
].join('\r\n');

/** Crea la aplicación sin escuchar (la usan main.ts y las pruebas). */
export function crearApp(
  entorno: Entorno,
  opciones: OpcionesApp = {},
): Promise<NestFastifyApplication> {
  return crearAppCon(AppModule.con(entorno, opciones), entorno);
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
    bodyLimit: TOPE_CUERPO,
    requestTimeout: TOPE_RECEPCION_MS,
    // Como el de Fastify, pero con el formato propio y sin mensajes en inglés.
    clientErrorHandler: (error: NodeJS.ErrnoException, socket) => {
      if (error.code === 'ECONNRESET' || socket.destroyed || !socket.writable) {
        socket.destroy();
        return;
      }
      socket.end(RESPUESTA_SOLICITUD_ROTA);
    },
    // El router responde una URL mal formada (400) o un parámetro muy largo (414) antes de
    // cualquier hook y sin pasar por Nest: aquí van con el mismo formato y las cabeceras.
    frameworkErrors: (error: FastifyError, peticion: FastifyRequest, respuesta: FastifyReply) => {
      ponerCabeceras(peticion, respuesta);
      respuesta.header('content-security-policy', "default-src 'none';frame-ancestors 'none'");
      respuesta.header('x-content-type-options', 'nosniff');
      respuesta.header('x-frame-options', 'DENY');
      void responderError(error, peticion, respuesta);
      // Estas respuestas no pasan por los hooks: la línea del log se escribe aquí.
      registrarSolicitud(peticion, respuesta);
    },
  });
  const fastify = adaptador.getInstance();
  // Solo JSON: un formulario o texto plano son envíos "simples" que cualquier página ajena
  // puede disparar sin preflight de CORS (CSRF). Nest no registra los suyos (bodyParser: false).
  fastify.removeContentTypeParser('text/plain');
  // Imágenes de productos (3.4): solo en su ruta y con su propio tope. Pedir un tipo de imagen
  // es una solicitud "no simple" (preflight de CORS). El parser corre antes que la guardia de
  // Nest, así que aquí se exigen ya la sesión, el origen y el token CSRF: sin ellos no se lee
  // ni un byte (auditoría de la 3.4). La guardia vuelve a revisarlos después.
  let auth: AuthAdminService | undefined;
  let lecturas = 0;
  fastify.addContentTypeParser([...TIPOS_IMAGEN], (peticion, flujo, listo) => {
    const fallar = (error: unknown) => {
      // Lo que quede del cuerpo no se lee: la conexión se cierra tras la respuesta.
      peticion.cerrarConexion = true;
      listo(error as Error, undefined);
    };
    if (!RUTAS_CON_IMAGEN.has(peticion.routeOptions.url ?? '')) {
      fallar(new ErrorApi(415, 'tipo_no_admitido', 'El tipo de contenido no se admite.'));
      return;
    }
    if (Number(peticion.headers['content-length'] ?? 0) > TOPE_IMAGEN) {
      fallar(demasiadoGrande());
      return;
    }
    if (!auth) {
      fallar(new Error('Ruta de imágenes sin el módulo de autenticación del admin'));
      return;
    }
    verificarAcceso(peticion, 'completa', auth, entorno.ADMIN_ORIGEN)
      .then(() => {
        if (lecturas >= MAX_LECTURAS_IMAGEN) {
          throw new ErrorApi(503, 'servicio_ocupado', MENSAJE_OCUPADO);
        }
        lecturas++;
        return leerCuerpo(flujo, TOPE_IMAGEN).finally(() => {
          lecturas--;
        });
      })
      .then((datos) => listo(null, datos), fallar);
  });
  fastify.addHook('onSend', (peticion, respuesta, cuerpo, listo) => {
    if (peticion.cerrarConexion) respuesta.header('connection', 'close');
    listo(null, cuerpo);
  });

  fastify.addHook('onRequest', (peticion, respuesta, listo) => {
    ponerCabeceras(peticion, respuesta);
    listo();
  });
  fastify.addHook('onResponse', (peticion, respuesta, listo) => {
    registrarSolicitud(peticion, respuesta);
    listo();
  });

  const app = await NestFactory.create<NestFastifyApplication>(modulo, adaptador, {
    bufferLogs: true,
    bodyParser: false,
  });
  app.useLogger(new RegistroNest(fastify.log));
  // Los módulos de prueba sin autenticación del admin no tienen la ruta de imágenes.
  try {
    auth = app.get(AuthAdminService, { strict: false });
  } catch {
    auth = undefined;
  }
  // Nest pasa por este filtro también los errores de Fastify (JSON mal formado, cuerpo muy
  // grande, tipo no admitido) y las rutas que no existen.
  app.useGlobalFilters(new FiltroErrores());
  app.useSecurityHeaders({
    contentSecurityPolicy: { useDefaults: false, directives: CSP },
    xFrameOptions: { action: 'deny' },
  });
  app.enableShutdownHooks();
  return app;
}
