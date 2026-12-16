import { randomUUID } from 'node:crypto';
import type { LoggerService } from '@nestjs/common';
import { type FastifyBaseLogger, type FastifyServerOptions, LogController } from 'fastify';
import type { Entorno } from '../entorno.js';

/**
 * Nombres de campo que se ocultan en los logs, en la raíz del registro y hasta dos niveles
 * por debajo (más hondo no se cubre: nunca se registra un cuerpo ni una fila de cliente,
 * docs/03 §10 y Ley 1581). El código del OTP se llama `otp` o `codigoOtp`.
 */
const NOMBRES_OCULTOS = [
  'authorization',
  'cf-access-jwt-assertion',
  'cookie',
  'set-cookie',
  'x-api-key',
  'apiKey',
  'contrasena',
  'clave',
  'secreto',
  'token',
  'otp',
  'codigoOtp',
  'totp',
  'MASTER_KEY',
  // Autenticación del admin (auditoría de la 3.2).
  'codigo',
  'codigosRecuperacion',
  'uri',
  'passwordHash',
  'contrasenaHash',
  'tokenHash',
  'secretoEnc',
  'totpSecretEnc',
  // Autorización del admin (revisión de la 3.3).
  'nueva',
  'actual',
  'csrf',
  'x-csrf-token',
  'documento',
  'nit',
  'cedula',
  'correo',
  'email',
  'nombre',
  'telefono',
];

export const CAMPOS_OCULTOS = NOMBRES_OCULTOS.flatMap((nombre) => {
  const campo = `["${nombre}"]`;
  return [campo, `*${campo}`, `*.*${campo}`];
});

/** Propiedades de un error que llegan al log: las demás pueden traer datos del cliente. */
const MAX_MENSAJE_ERROR = 500;
const MAX_CAUSAS = 3;

export type ErrorRegistrado = {
  type: string;
  message: string;
  stack: string;
  code?: string;
  cause?: ErrorRegistrado;
};

/**
 * Serializa un error con lista blanca: tipo, código, mensaje recortado, pila y causa (con el
 * mismo filtro). Se descartan `detail` y `meta` (PostgreSQL y Prisma traen ahí los valores
 * repetidos), `requestBodyValues` (el AI SDK trae ahí la conversación) y cualquier otra.
 */
export function serializarError(error: unknown, profundidad = 0): ErrorRegistrado {
  if (!(error instanceof Error)) {
    return { type: error === null ? 'null' : typeof error, message: '(no es un Error)', stack: '' };
  }
  const registrado: ErrorRegistrado = {
    type: error.name,
    message: error.message.slice(0, MAX_MENSAJE_ERROR),
    stack: error.stack ?? '',
  };
  const { code } = error as { code?: unknown };
  if (typeof code === 'string' || typeof code === 'number') registrado.code = String(code);
  if (error.cause !== undefined && profundidad < MAX_CAUSAS) {
    registrado.cause = serializarError(error.cause, profundidad + 1);
  }
  return registrado;
}

/** Dónde escribir los logs en vez de la salida estándar (las pruebas lo usan para leerlos). */
export interface DestinoDeRegistro {
  write(linea: string): void;
}

/** Opciones de Fastify para los logs JSON (pino) y el id de cada solicitud. */
export function opcionesDeRegistro(
  entorno: Entorno,
  destino?: DestinoDeRegistro,
): FastifyServerOptions {
  return {
    logger: {
      level: entorno.NODE_ENV === 'test' && !destino ? 'silent' : 'info',
      ...(destino ? { stream: destino } : {}),
      redact: { paths: CAMPOS_OCULTOS, censor: '[oculto]' },
      serializers: { err: (error: unknown) => serializarError(error) },
      timestamp: () => `,"time":"${new Date().toISOString()}"`,
    },
    // El id lo pone siempre la API: uno que llegue de afuera podría mezclar o falsear registros.
    genReqId: () => randomUUID(),
    requestIdHeader: false,
    // Una sola línea por solicitud (la escribe crearAppCon), con el patrón de la ruta.
    logController: new LogController({
      requestIdLogLabel: 'solicitud',
      disableRequestLogging: true,
    }),
  };
}

/** Ruta sin la consulta: allí podría ir un documento o un correo. */
export function rutaSinConsulta(url: string): string {
  const fin = url.search(/[?#]/);
  return fin === -1 ? url : url.slice(0, fin);
}

const PILA = /\n\s+at /;

/** Adapta el logger de Fastify (pino) para los mensajes propios de Nest. */
export class RegistroNest implements LoggerService {
  constructor(private readonly pino: FastifyBaseLogger) {}

  private escribir(
    nivel: 'info' | 'warn' | 'error' | 'debug' | 'trace' | 'fatal',
    mensaje: unknown,
    extra: unknown[],
  ) {
    // Nest llama error(mensaje, pila?, contexto?): una pila se reconoce por sus líneas "at".
    const pila = extra.find((e): e is string => typeof e === 'string' && PILA.test(e));
    const ultimo = extra.at(-1);
    const contexto = typeof ultimo === 'string' && ultimo !== pila ? ultimo : undefined;
    if (mensaje instanceof Error) {
      this.pino[nivel]({ contexto, err: mensaje }, mensaje.message);
    } else if (typeof mensaje === 'string') {
      this.pino[nivel]({ contexto, pila }, mensaje);
    } else {
      // Como objeto (no como texto) para que se le apliquen los campos ocultos.
      this.pino[nivel]({ contexto, pila, datos: mensaje });
    }
  }

  log(mensaje: unknown, ...extra: unknown[]) {
    this.escribir('info', mensaje, extra);
  }
  error(mensaje: unknown, ...extra: unknown[]) {
    this.escribir('error', mensaje, extra);
  }
  warn(mensaje: unknown, ...extra: unknown[]) {
    this.escribir('warn', mensaje, extra);
  }
  debug(mensaje: unknown, ...extra: unknown[]) {
    this.escribir('debug', mensaje, extra);
  }
  verbose(mensaje: unknown, ...extra: unknown[]) {
    this.escribir('trace', mensaje, extra);
  }
  fatal(mensaje: unknown, ...extra: unknown[]) {
    this.escribir('fatal', mensaje, extra);
  }
}
