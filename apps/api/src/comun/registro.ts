import { randomUUID } from 'node:crypto';
import type { LoggerService } from '@nestjs/common';
import { type FastifyBaseLogger, type FastifyServerOptions, LogController } from 'fastify';
import type { Entorno } from '../entorno.js';

/**
 * Campos que nunca se escriben en los logs, aunque alguien los registre por error.
 * Las filas de clientes (documento, nombre, correo) tampoco van al log (docs/03, Ley 1581).
 */
export const CAMPOS_OCULTOS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.contrasena',
  '*.clave',
  '*.token',
  '*.codigo',
  '*.documento',
  '*.correo',
];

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
      timestamp: () => `,"time":"${new Date().toISOString()}"`,
    },
    // El id lo pone siempre la API: uno que llegue de afuera podría mezclar o falsear registros.
    genReqId: () => randomUUID(),
    requestIdHeader: false,
    // Una sola línea por solicitud (la escribe crearAppCon), sin la consulta de la URL.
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

/** Adapta el logger de Fastify (pino) para los mensajes propios de Nest. */
export class RegistroNest implements LoggerService {
  constructor(private readonly pino: FastifyBaseLogger) {}

  private escribir(
    nivel: 'info' | 'warn' | 'error' | 'debug' | 'trace' | 'fatal',
    mensaje: unknown,
    extra: unknown[],
  ) {
    // Nest llama error(mensaje, pila?, contexto?): el último texto es el contexto.
    const ultimo = extra.at(-1);
    const contexto = typeof ultimo === 'string' ? ultimo : undefined;
    const pila = extra.length >= 2 && typeof extra[0] === 'string' ? extra[0] : undefined;
    if (mensaje instanceof Error) {
      this.pino[nivel]({ contexto, err: mensaje }, mensaje.message);
    } else {
      const texto = typeof mensaje === 'string' ? mensaje : JSON.stringify(mensaje);
      this.pino[nivel]({ contexto, pila }, texto);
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
