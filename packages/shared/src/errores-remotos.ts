/**
 * Reporte de errores a Sentry desde el servidor (tarea 8.5, ADR-034, docs/03 §40). Solo en la API
 * y el worker; apagado si no hay DSN.
 *
 * A Sentry solo van el tipo del error, su código (`P2002`, `ECONNREFUSED`…) y la pila, con las
 * etiquetas que se pasan aquí (el servicio, la cola, el id de la solicitud para buscarla en el log
 * del servidor). Nunca el mensaje: el de la BD trae valores de las filas, el del SMTP correos, el
 * de una librería la URL con credenciales. Tampoco la petición, el usuario, el nombre del servidor
 * ni las migas: el evento se vuelve a armar desde cero en {@link eventoSinDatos}.
 *
 * Se usa `@sentry/core` y no `@sentry/node`: sin OpenTelemetry, sin instrumentación automática y
 * con una sola dependencia. Por eso tampoco hay trazas, sesiones ni captura automática de las
 * excepciones no atrapadas: el proceso sale antes de que el envío termine, y un contenedor que se
 * reinicia ya se ve en el log y en Uptime Kuma.
 */

import {
  createStackParser,
  createTransport,
  dedupeIntegration,
  type ErrorEvent,
  type EventHint,
  makeDsn,
  type Transport,
  type BaseTransportOptions,
} from '@sentry/core';
import { nodeStackLineParser, ServerRuntimeClient } from '@sentry/core/server';

export interface OpcionesErroresRemotos {
  /** El DSN del proyecto de Sentry; sin él no se reporta nada. */
  dsn?: string | undefined;
  servicio: 'api' | 'worker';
  /** `production`, `development`… */
  entorno: string;
  /** La versión desplegada (la etiqueta de la imagen), si se conoce. */
  version?: string | undefined;
  /** Tope de eventos por hora del proceso (el plan gratis de Sentry tiene un cupo al mes). */
  topePorHora?: number | undefined;
  /** Para las pruebas: cómo se envía cada sobre. */
  enviar?: (
    url: string,
    cuerpo: string | Uint8Array,
    cabeceras: Record<string, string>,
  ) => Promise<number>;
}

/** Etiquetas que pueden acompañar un error: identificadores, nunca datos de una persona. */
export type EtiquetasError = Readonly<Record<string, string>>;

const ETIQUETA = /^[a-z_]{1,32}$/;
const VALOR_ETIQUETA = /^[A-Za-z0-9_.:-]{1,200}$/;
const CODIGO = /^[A-Za-z0-9_.-]{1,40}$/;
const TIPO = /^[A-Za-z_$][A-Za-z0-9_$.]{0,99}$/;
const MAX_MARCOS = 50;

let cliente: ServerRuntimeClient | undefined;
let etiquetasFijas: Record<string, string> = {};
let tope = 60;
let ventana = { desde: 0, enviados: 0 };

/** ¿Es un DSN que Sentry acepta, con https? */
export function esDsnValido(dsn: string): boolean {
  if (!/^https:\/\//.test(dsn)) return false;
  return makeDsn(dsn) !== undefined;
}

/** Envía un sobre con `fetch`, con un tope de 10 s. Devuelve el estado HTTP. */
async function enviarConFetch(
  url: string,
  cuerpo: string | Uint8Array,
  cabeceras: Record<string, string>,
): Promise<number> {
  const respuesta = await fetch(url, {
    method: 'POST',
    body: cuerpo,
    headers: cabeceras,
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  await respuesta.body?.cancel();
  return respuesta.status;
}

function transporte(enviar: NonNullable<OpcionesErroresRemotos['enviar']>) {
  return (opciones: BaseTransportOptions): Transport =>
    createTransport(opciones, async (peticion) => ({
      statusCode: await enviar(opciones.url, peticion.body, {
        'content-type': 'application/x-sentry-envelope',
        ...opciones.headers,
      }),
    }));
}

/**
 * Prende el reporte si hay un DSN válido. Devuelve si quedó prendido. Un DSN mal escrito no tumba
 * el proceso: se avisa en el log y se sigue sin reporte.
 */
export function iniciarErroresRemotos(opciones: OpcionesErroresRemotos): boolean {
  if (!opciones.dsn) return false;
  if (!esDsnValido(opciones.dsn)) {
    console.warn('[errores] SENTRY_DSN no es un DSN https válido: el reporte queda apagado.');
    return false;
  }
  tope = opciones.topePorHora ?? 60;
  ventana = { desde: 0, enviados: 0 };
  etiquetasFijas = { servicio: opciones.servicio };
  cliente = new ServerRuntimeClient({
    dsn: opciones.dsn,
    environment: opciones.entorno,
    ...(opciones.version && VALOR_ETIQUETA.test(opciones.version)
      ? { release: opciones.version }
      : {}),
    platform: 'node',
    runtime: { name: 'node', version: process.version },
    integrations: [dedupeIntegration()],
    transport: transporte(opciones.enviar ?? enviarConFetch),
    stackParser: createStackParser(nodeStackLineParser()),
    sendDefaultPii: false,
    sendClientReports: false,
    maxBreadcrumbs: 0,
    beforeSend: (evento, pista) => (dentroDelTope() ? eventoSinDatos(evento, pista) : null),
  });
  cliente.init();
  return true;
}

/** Cuenta el evento en la hora actual; falso si ya se llegó al tope. */
function dentroDelTope(ahora = Date.now()): boolean {
  if (ahora - ventana.desde >= 3_600_000) ventana = { desde: ahora, enviados: 0 };
  if (ventana.enviados >= tope) return false;
  ventana.enviados += 1;
  return true;
}

/** Reporta un error, si el reporte está prendido. Nunca lanza. */
export function reportarError(error: unknown, etiquetas: EtiquetasError = {}): void {
  if (!cliente) return;
  try {
    // El cliente no pone el error original en la pista (lo hace el scope): va aquí.
    cliente.captureException(error, { originalException: error, data: { etiquetas } });
  } catch {
    // El reporte nunca hace fallar lo que se estaba haciendo.
  }
}

/** Espera hasta `ms` a que salgan los eventos pendientes y apaga el reporte. */
export async function cerrarErroresRemotos(ms = 2_000): Promise<void> {
  const actual = cliente;
  cliente = undefined;
  if (actual) await Promise.resolve(actual.close(ms)).catch(() => false);
}

/** El código de un error (`P2002`, `ECONNREFUSED`), si tiene uno con forma de código. */
function codigoDe(error: unknown): string | undefined {
  const codigo = (error as { code?: unknown } | null)?.code;
  return typeof codigo === 'string' && CODIGO.test(codigo) ? codigo : undefined;
}

function tipoDe(error: unknown, tipoDelEvento: string | undefined): string {
  if (error instanceof Error && TIPO.test(error.name)) return error.name;
  if (tipoDelEvento && TIPO.test(tipoDelEvento)) return tipoDelEvento;
  return error instanceof Error ? 'Error' : typeof error;
}

/**
 * El evento que sí sale: se arma desde cero con lo que no puede traer datos personales. Exportado
 * para las pruebas.
 */
export function eventoSinDatos(evento: ErrorEvent, pista: EventHint): ErrorEvent {
  const original = pista.originalException;
  const excepcion = evento.exception?.values?.at(-1);
  const tipo = tipoDe(original, excepcion?.type);
  const codigo = codigoDe(original);
  const marcos = (excepcion?.stacktrace?.frames ?? []).slice(-MAX_MARCOS).map((marco) => ({
    ...(marco.filename !== undefined && { filename: marco.filename }),
    ...(marco.module !== undefined && { module: marco.module }),
    ...(marco.function !== undefined && { function: marco.function }),
    ...(marco.lineno !== undefined && { lineno: marco.lineno }),
    ...(marco.colno !== undefined && { colno: marco.colno }),
    ...(marco.in_app !== undefined && { in_app: marco.in_app }),
  }));
  const etiquetas: Record<string, string> = { ...etiquetasFijas };
  const pedidas = (pista.data as { etiquetas?: unknown } | undefined)?.etiquetas;
  if (pedidas && typeof pedidas === 'object') {
    for (const [clave, valor] of Object.entries(pedidas)) {
      if (ETIQUETA.test(clave) && typeof valor === 'string' && VALOR_ETIQUETA.test(valor)) {
        etiquetas[clave] = valor;
      }
    }
  }
  if (codigo) etiquetas.codigo = codigo;
  return {
    type: undefined,
    ...(evento.event_id !== undefined && { event_id: evento.event_id }),
    ...(evento.timestamp !== undefined && { timestamp: evento.timestamp }),
    ...(evento.environment !== undefined && { environment: evento.environment }),
    ...(evento.release !== undefined && { release: evento.release }),
    ...(evento.sdk?.name !== undefined &&
      evento.sdk.version !== undefined && {
        sdk: { name: evento.sdk.name, version: evento.sdk.version },
      }),
    platform: 'node',
    level: 'error',
    tags: etiquetas,
    contexts: { runtime: { name: 'node', version: process.version } },
    exception: {
      values: [
        {
          type: tipo,
          value: codigo ? `${tipo} ${codigo}` : tipo,
          ...(marcos.length > 0 && { stacktrace: { frames: marcos } }),
          mechanism: { type: 'generic', handled: true },
        },
      ],
    },
  };
}
