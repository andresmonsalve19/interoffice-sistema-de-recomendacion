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
  /** Tope de eventos por día del proceso: un error que se repite no agota el cupo del mes. */
  topePorDia?: number | undefined;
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
// Empieza con una letra: un «código» de solo dígitos puede ser una cédula o un NIT.
const CODIGO = /^[A-Za-z][A-Za-z0-9_.-]{0,39}$/;
const TIPO = /^[A-Za-z_$][A-Za-z0-9_$.]{0,99}$/;
const MAX_MARCOS = 50;
/** Un marco de la pila: una ruta de archivo y un nombre de función, nunca texto libre. */
const ARCHIVO = /^(?:\/|node:|file:\/\/|[A-Za-z]:[\\/])[\w./\\@:+-]{1,300}$/;
const FUNCION = /^(?:\?|(?:new |async )?[\w$.<>]{1,150}(?: \[as [\w$.]{1,80}\])?)$/;
const MODULO = /^[\w$.@:/-]{1,200}$/;
const LINEA_DE_PILA = /^\s+at /;
/** El mismo tipo y código no se reporta dos veces en 10 minutos. */
const REPETIDO_MS = 10 * 60_000;
const MAX_VISTOS = 200;
const analizarPila = createStackParser(nodeStackLineParser());

let cliente: ServerRuntimeClient | undefined;
let etiquetasFijas: Record<string, string> = {};
let tope = { hora: 30, dia: 100 };
let ventanas = { hora: { desde: 0, enviados: 0 }, dia: { desde: 0, enviados: 0 } };
let vistos = new Map<string, number>();

/** ¿Es un DSN que Sentry acepta, con https? */
export function esDsnValido(dsn: string): boolean {
  if (!/^https:\/\//.test(dsn)) return false;
  return makeDsn(dsn) !== undefined;
}

/** ¿Es una versión que puede ir como `release` (el commit de la imagen)? */
export function esVersionValida(version: string): boolean {
  return VALOR_ETIQUETA.test(version);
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
  // Un segundo arranque no deja vivo el cliente anterior (sus envíos pendientes salen solos).
  const anterior = cliente;
  cliente = undefined;
  if (anterior) void Promise.resolve(anterior.close(0)).catch(() => false);
  tope = { hora: opciones.topePorHora ?? 30, dia: opciones.topePorDia ?? 100 };
  ventanas = { hora: { desde: 0, enviados: 0 }, dia: { desde: 0, enviados: 0 } };
  vistos = new Map();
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
    stackParser: analizarPila,
    sendDefaultPii: false,
    sendClientReports: false,
    maxBreadcrumbs: 0,
    beforeSend: (evento, pista) => {
      const limpio = eventoSinDatos(evento, pista);
      return admitir(limpio.exception?.values?.[0]?.value ?? '') ? limpio : null;
    },
  });
  cliente.init();
  return true;
}

/**
 * ¿Sale este evento? No, si el mismo tipo y código ya salió hace menos de 10 minutos, o si ya se
 * llegó al tope de la hora o del día: un 500 que alguien provoca desde afuera, o un SMTP caído que
 * falla cada 10 minutos, no agotan el cupo del mes y dejan ver los errores nuevos.
 */
function admitir(clave: string, ahora = Date.now()): boolean {
  const ultimo = vistos.get(clave);
  if (ultimo !== undefined && ahora - ultimo < REPETIDO_MS) return false;
  if (ahora - ventanas.hora.desde >= 3_600_000) ventanas.hora = { desde: ahora, enviados: 0 };
  if (ahora - ventanas.dia.desde >= 86_400_000) ventanas.dia = { desde: ahora, enviados: 0 };
  if (ventanas.hora.enviados >= tope.hora || ventanas.dia.enviados >= tope.dia) return false;
  ventanas.hora.enviados += 1;
  ventanas.dia.enviados += 1;
  if (vistos.size >= MAX_VISTOS) vistos = new Map();
  vistos.set(clave, ahora);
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

/**
 * Los marcos de la pila, leídos otra vez del error y no del evento: el analizador de Sentry toma
 * cualquier línea con «at » del mensaje («chat de ventas, cédula …») como un marco. Aquí se quita
 * el mensaje, solo cuentan las líneas que empiezan con «at » y cada marco necesita una ruta, una
 * línea y una columna (auditoría de la 8.5).
 */
function marcosDe(error: unknown) {
  if (!(error instanceof Error) || typeof error.stack !== 'string') return [];
  let pila = error.stack;
  if (error.message !== '') {
    const inicio = pila.indexOf(error.message);
    if (inicio >= 0) pila = pila.slice(inicio + error.message.length);
  }
  const lineas = pila.split('\n').filter((linea) => LINEA_DE_PILA.test(linea));
  const marcos = analizarPila(lineas.join('\n')).flatMap(
    ({ filename, module: modulo, function: funcion, lineno, colno, in_app }) =>
      filename !== undefined &&
      ARCHIVO.test(filename) &&
      lineno !== undefined &&
      colno !== undefined &&
      (funcion === undefined || FUNCION.test(funcion)) &&
      (modulo === undefined || MODULO.test(modulo))
        ? [
            {
              filename,
              ...(modulo !== undefined && { module: modulo }),
              ...(funcion !== undefined && { function: funcion }),
              lineno,
              colno,
              ...(in_app !== undefined && { in_app }),
            },
          ]
        : [],
  );
  return marcos.slice(-MAX_MARCOS);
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
  const marcos = marcosDe(original);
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
