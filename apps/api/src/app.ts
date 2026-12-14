import 'reflect-metadata';
import type { DynamicModule, Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule, type OpcionesApp } from './app.module.js';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AuthAdminService } from './auth-admin/auth-admin.service.js';
import {
  CABECERA_ACCESS,
  type IdentidadAccess,
  normalizarRuta,
  VerificadorCloudflareAccess,
} from './auth-admin/access.js';
import { esRutaDelAdmin, verificarAcceso } from './auth-admin/guardia.js';
import { RUTA_SUBIDA_IMAGEN } from './catalogo/imagenes.controller.js';
import { TOPE_ARCHIVO_IMPORTACION } from '@interoffice/shared';
import { cerrarErroresRemotos } from '@interoffice/shared/errores-remotos';
import { MENSAJE_OCUPADO, TIPOS_IMAGEN, TOPE_IMAGEN } from './catalogo/imagen.js';
import { ErrorApi } from './comun/error-api.js';
import { RUTA_SUBIDA_IMPORTACION, TIPO_XLSX } from './importaciones/importaciones.controller.js';
import { leerCuerpo, solicitudIncompleta } from './comun/leer-cuerpo.js';
import { FiltroErrores, responderError } from './comun/errores.js';
import { registrarSolicitud } from './comun/registro-solicitud.js';
import { type DestinoDeRegistro, opcionesDeRegistro, RegistroNest } from './comun/registro.js';
import type { Entorno } from './entorno.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** El cuerpo quedó sin leer (error al recibir una imagen): no se reutiliza la conexión. */
    cerrarConexion?: boolean;
    /** Quién pasó por Cloudflare Access (8.2), en las rutas de /admin-api. */
    identidadAccess?: IdentidadAccess;
  }
}

/**
 * Caddy pregunta aquí (`forward_auth`) si cada solicitud a Uptime Kuma trae un JWT de Access
 * válido para su aplicación (8.5, ADR-034). Caddy no la enruta desde ningún host público.
 */
export const RUTA_ACCESS_MONITOREO = '/interno/access/monitoreo';

/** Tope del cuerpo JSON. Una ruta que necesite más (p. ej. una carga) lo sube solo para ella. */
export const TOPE_CUERPO = 64 * 1024;

/**
 * Cuerpos binarios que la API acepta, cada uno solo en sus rutas y con su tope. En las demás
 * rutas, el tipo es un 415 sin leerlo.
 */
interface CuerpoBinario {
  tipos: readonly string[];
  rutas: ReadonlySet<string>;
  tope: number;
  /** Lecturas a la vez en toda la API: cada una retiene hasta `tope` bytes en memoria. */
  maxLecturas: number;
  demasiadoGrande: () => ErrorApi;
  ocupado: () => ErrorApi;
}

const CUERPOS_BINARIOS: readonly CuerpoBinario[] = [
  {
    // La cola de sharp (imagen.ts) solo cuenta las que ya se leyeron (auditoría de la 3.4).
    tipos: TIPOS_IMAGEN,
    rutas: new Set([RUTA_SUBIDA_IMAGEN]),
    tope: TOPE_IMAGEN,
    maxLecturas: 4,
    demasiadoGrande: () => new ErrorApi(413, 'demasiado_grande', 'La imagen pesa más de 5 MB.'),
    ocupado: () => new ErrorApi(503, 'servicio_ocupado', MENSAJE_OCUPADO),
  },
  {
    // Excel para la importación masiva (3.5, ADR-009): se guarda en disco y lo lee el worker.
    tipos: [TIPO_XLSX],
    rutas: new Set([RUTA_SUBIDA_IMPORTACION]),
    tope: TOPE_ARCHIVO_IMPORTACION,
    maxLecturas: 2,
    demasiadoGrande: () => new ErrorApi(413, 'demasiado_grande', 'El archivo pesa más de 10 MB.'),
    ocupado: () =>
      new ErrorApi(503, 'servicio_ocupado', 'Hay otro archivo subiéndose. Intente de nuevo.'),
  },
];

/**
 * Tiempo máximo para recibir una solicitud completa. Sin él (el valor de Fastify), un envío a
 * un byte por segundo retiene la conexión y su memoria sin límite.
 */
export const TOPE_RECEPCION_MS = 60_000;

/** La API solo responde JSON: no carga nada ni se deja enmarcar. */
const CSP = { 'default-src': ["'none'"], 'frame-ancestors': ["'none'"] };

/** Cabeceras propias de toda respuesta. */
function ponerCabeceras(peticion: FastifyRequest, respuesta: FastifyReply) {
  // Para soporte: el id permite encontrar la solicitud en los logs.
  respuesta.header('x-request-id', peticion.id);
  // Las respuestas llevan precios y datos de clientes: nadie las guarda en caché.
  respuesta.header('cache-control', 'no-store');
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
  /** Solo las pruebas: un verificador de Cloudflare Access con claves y reloj propios. */
  verificadorCloudflare?: VerificadorCloudflareAccess,
  /** Solo las pruebas: el verificador de la aplicación de Access de Uptime Kuma. */
  verificadorMonitoreo?: VerificadorCloudflareAccess,
): Promise<NestFastifyApplication> {
  const adaptador = new FastifyAdapter({
    ...opcionesDeRegistro(entorno, destinoDeRegistro),
    // Solo Caddy dice la IP del cliente (en producción, su IP fija en la red del borde,
    // docs/03 §8 P5). Caddy, a su vez, solo la toma de CF-Connecting-IP si quien conecta es
    // Cloudflare.
    trustProxy: entorno.PROXY_CONFIABLE,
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
  // Imágenes de productos (3.4) y Excel de importación (3.5): solo en su ruta y con su tope.
  // Pedir esos tipos es una solicitud "no simple" (preflight de CORS). El parser corre antes
  // que la guardia de Nest, así que aquí se exigen ya la sesión, el origen y el token CSRF:
  // sin ellos no se lee ni un byte (auditoría de la 3.4). La guardia vuelve a revisarlos.
  let auth: AuthAdminService | undefined;
  for (const cuerpo of CUERPOS_BINARIOS) {
    agregarLectorBinario(fastify, cuerpo, () => auth, entorno.ADMIN_ORIGEN);
  }
  fastify.addHook('onSend', (peticion, respuesta, cuerpo, listo) => {
    if (peticion.cerrarConexion) respuesta.header('connection', 'close');
    listo(null, cuerpo);
  });

  fastify.addHook('onRequest', (peticion, respuesta, listo) => {
    ponerCabeceras(peticion, respuesta);
    listo();
  });
  // Cloudflare Access (8.2, ADR-032): todo /admin-api exige su JWT antes de cualquier otra
  // cosa, incluso el login. Se mira la ruta registrada y también la URL normalizada, para
  // que una ruta inexistente bajo /admin-api no responda distinto con o sin Access.
  const cloudflareAccess =
    verificadorCloudflare ??
    (entorno.ACCESS &&
      new VerificadorCloudflareAccess(entorno.ACCESS, {
        avisar: (mensaje) => fastify.log.warn(mensaje),
      }));
  if (cloudflareAccess) {
    fastify.addHook('onRequest', async (peticion) => {
      const delAdmin =
        esRutaDelAdmin(peticion.routeOptions.url ?? '') ||
        esRutaDelAdmin(normalizarRuta(peticion.url));
      if (delAdmin) {
        peticion.identidadAccess = await cloudflareAccess.verificar(
          peticion.headers[CABECERA_ACCESS],
        );
      }
    });
  }
  // Sin la AUD de Kuma la ruta no existe: Caddy recibe un 404 y Kuma queda cerrado.
  const accesoMonitoreo =
    verificadorMonitoreo ??
    (entorno.ACCESS_MONITOREO &&
      new VerificadorCloudflareAccess(entorno.ACCESS_MONITOREO, {
        avisar: (mensaje) => fastify.log.warn(mensaje),
      }));
  if (accesoMonitoreo) {
    // Fuera de Nest: el error se responde aquí, con el mismo formato que el resto de la API.
    fastify.get(RUTA_ACCESS_MONITOREO, async (peticion, respuesta) => {
      try {
        await accesoMonitoreo.verificar(peticion.headers[CABECERA_ACCESS]);
      } catch (error) {
        return responderError(error, peticion, respuesta);
      }
      return respuesta.code(204).send();
    });
  }
  fastify.addHook('onResponse', (peticion, respuesta, listo) => {
    registrarSolicitud(peticion, respuesta);
    listo();
  });
  // Lo que Sentry tenga pendiente sale antes de que el proceso termine (8.5).
  fastify.addHook('onClose', async () => {
    await cerrarErroresRemotos();
  });

  const app = await NestFactory.create<NestFastifyApplication>(modulo, adaptador, {
    bufferLogs: true,
    bodyParser: false,
  });
  app.useLogger(new RegistroNest(fastify.log));
  // Los módulos de prueba sin autenticación del admin no tienen las rutas binarias.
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

/** Registra el parser de un cuerpo binario (ver `CUERPOS_BINARIOS`). */
function agregarLectorBinario(
  fastify: FastifyInstance,
  cuerpo: CuerpoBinario,
  auth: () => AuthAdminService | undefined,
  adminOrigen: string,
) {
  let lecturas = 0;
  fastify.addContentTypeParser([...cuerpo.tipos], (peticion, flujo, listo) => {
    const fallar = (error: unknown) => {
      // Lo que quede del cuerpo no se lee: la conexión se cierra tras la respuesta.
      peticion.cerrarConexion = true;
      listo(error as Error, undefined);
    };
    if (!cuerpo.rutas.has(peticion.routeOptions.url ?? '')) {
      fallar(new ErrorApi(415, 'tipo_no_admitido', 'El tipo de contenido no se admite.'));
      return;
    }
    if (Number(peticion.headers['content-length'] ?? 0) > cuerpo.tope) {
      fallar(cuerpo.demasiadoGrande());
      return;
    }
    const servicio = auth();
    if (!servicio) {
      fallar(new Error('Ruta binaria sin el módulo de autenticación del admin'));
      return;
    }
    verificarAcceso(peticion, 'completa', servicio, adminOrigen)
      .then(() => {
        // Si el cliente cortó mientras se revisaba la sesión, no se ocupa un cupo.
        if (flujo.destroyed) throw solicitudIncompleta();
        if (lecturas >= cuerpo.maxLecturas) throw cuerpo.ocupado();
        lecturas++;
        return leerCuerpo(flujo, cuerpo.tope, cuerpo.demasiadoGrande).finally(() => {
          lecturas--;
        });
      })
      .then((datos) => listo(null, datos), fallar);
  });
}
