/**
 * Análisis de un Excel en un hilo aparte (docs/03 §9). Los lectores son síncronos en su mayor
 * parte: un tiempo límite de la cola (pg-boss) no detiene código que no cede el control, y un
 * archivo hostil que pase la revisión podría bloquear el proceso o agotar su memoria. Aquí:
 *
 * - El lector corre en un `worker_thread` con tope de memoria (`resourceLimits`) y sin las
 *   variables de entorno del proceso (secretos). Como mucho ANALISIS_SIMULTANEOS a la vez: los
 *   demás esperan turno (el tiempo límite corre desde que el hilo arranca), y si ya esperan
 *   ESPERAS_MAXIMAS se rechaza (AnalisisOcupadoError): cada espera retiene su archivo en memoria.
 * - El tope de memoria del hilo no es absoluto (V8 a veces termina el proceso entero al llegar
 *   al límite): el worker además debe correr con límite de memoria propio (docs/03 §9).
 * - Al vencer el tiempo el hilo se termina (`terminate()`), aunque esté en un bucle.
 * - Del hilo solo vuelve el resultado, o el nombre y el mensaje de un error propio (textos fijos,
 *   sin datos del archivo). Nunca `cause` ni la pila.
 *
 * La API y el worker deben usar estas funciones, no los lectores directamente.
 */
import { Worker } from 'node:worker_threads';
import {
  FormatoClientesError,
  revisarListas,
  type ClientesLeidos,
  type OpcionesClientes,
} from '../clientes/leer-clientes.js';
import { FormatoListaError, type ListaLeida } from '../listas/leer-lista.js';
import {
  FormatoStockError,
  revisarHoy,
  type OpcionesStock,
  type StockLeido,
} from '../stock/leer-stock.js';
import { ArchivoInvalidoError } from '../xlsx/archivo.js';
import { FormatoExcelError, type OpcionesLectura } from '../xlsx/libro.js';

export interface OpcionesAislamiento {
  /** Tiempo máximo del análisis, arranque del hilo incluido. Por defecto 60 s (docs/03 §9). */
  tiempoMaximoMs?: number;
  /**
   * Memoria máxima del hilo (montículo de objetos viejos). Por defecto 512 MB; mínimo 128: con
   * muy poca, V8 no alcanza ni a arrancar el hilo, o termina el proceso entero al llegar al límite.
   */
  memoriaMaximaMb?: number;
}

/** Lo que recibe el hilo (`hilo.ts`). */
export type Pedido =
  | { tipo: 'clientes'; archivo: Uint8Array; opciones: OpcionesClientes }
  | { tipo: 'lista'; archivo: Uint8Array; opciones: OpcionesLectura }
  | { tipo: 'stock'; archivo: Uint8Array; opciones: OpcionesStock };

/** Lo que devuelve el hilo. */
export type Respuesta =
  | { ok: true; resultado: unknown }
  | { ok: false; nombre: string; mensaje: string; tipo?: TipoErrorNativo };

/**
 * Tipos de error de JavaScript que el hilo puede informar de un fallo inesperado, para el log
 * interno: solo el tipo, nunca el mensaje ni la pila (pueden traer texto del archivo).
 */
export const TIPOS_ERROR_NATIVO = [
  'Error',
  'TypeError',
  'RangeError',
  'SyntaxError',
  'ReferenceError',
] as const;
export type TipoErrorNativo = (typeof TIPOS_ERROR_NATIVO)[number];

export async function leerClientesAislado(
  archivo: Uint8Array,
  opciones: OpcionesClientes = {},
  aislamiento: OpcionesAislamiento = {},
): Promise<ClientesLeidos> {
  // Las opciones se revisan aquí: dentro del hilo, un error de programación llegaría como
  // "No se pudo analizar el archivo".
  revisarListas(opciones.listas ?? [1, 2]);
  return enHilo({ tipo: 'clientes', archivo, opciones }, aislamiento) as Promise<ClientesLeidos>;
}

export function leerListaPreciosAislado(
  archivo: Uint8Array,
  opciones: OpcionesLectura = {},
  aislamiento: OpcionesAislamiento = {},
): Promise<ListaLeida> {
  return enHilo({ tipo: 'lista', archivo, opciones }, aislamiento) as Promise<ListaLeida>;
}

export async function leerStockAislado(
  archivo: Uint8Array,
  opciones: OpcionesStock = {},
  aislamiento: OpcionesAislamiento = {},
): Promise<StockLeido> {
  if (opciones.hoy !== undefined) revisarHoy(opciones.hoy);
  return enHilo({ tipo: 'stock', archivo, opciones }, aislamiento) as Promise<StockLeido>;
}

/** Los errores que el hilo puede devolver por su nombre; cualquier otro llega como genérico. */
const ERRORES = new Map<string, (mensaje: string) => Error>([
  ['ArchivoInvalidoError', (m) => new ArchivoInvalidoError(m)],
  ['FormatoExcelError', (m) => new FormatoExcelError(m)],
  ['FormatoClientesError', (m) => new FormatoClientesError(m)],
  ['FormatoListaError', (m) => new FormatoListaError(m)],
  ['FormatoStockError', (m) => new FormatoStockError(m)],
]);

/** Hay demasiados archivos esperando turno: el pedido no se analizó y puede repetirse luego. */
export class AnalisisOcupadoError extends Error {
  override readonly name = 'AnalisisOcupadoError';
}

const MEMORIA_MINIMA_MB = 128;
/** Análisis a la vez: cada hilo puede usar hasta `memoriaMaximaMb` (el VPS tiene 8 GB). */
const ANALISIS_SIMULTANEOS = 2;
/** Pedidos que pueden esperar turno a la vez. */
const ESPERAS_MAXIMAS = 8;

let enCurso = 0;
const enEspera: (() => void)[] = [];

/**
 * Espera un turno; devuelve la función que lo libera (y se lo pasa al siguiente en espera).
 * Exportada solo para las pruebas.
 */
export async function turno(): Promise<() => void> {
  if (enCurso < ANALISIS_SIMULTANEOS) enCurso++;
  else if (enEspera.length >= ESPERAS_MAXIMAS) {
    throw new AnalisisOcupadoError(
      'Hay muchos archivos analizándose: intente de nuevo en unos minutos.',
    );
  } else await new Promise<void>((resolve) => enEspera.push(resolve));
  return () => {
    const siguiente = enEspera.shift();
    if (siguiente) siguiente();
    else enCurso--;
  };
}

async function enHilo(pedido: Pedido, aislamiento: OpcionesAislamiento): Promise<unknown> {
  const { tiempoMaximoMs = 60_000, memoriaMaximaMb = 512 } = aislamiento;
  if (!(memoriaMaximaMb >= MEMORIA_MINIMA_MB) || !(tiempoMaximoMs > 0)) {
    throw new RangeError(
      `La memoria mínima es ${MEMORIA_MINIMA_MB} MB y el tiempo debe ser positivo.`,
    );
  }
  const liberar = await turno();
  try {
    return await analizarEnHilo(pedido, tiempoMaximoMs, memoriaMaximaMb);
  } finally {
    liberar();
  }
}

function analizarEnHilo(
  pedido: Pedido,
  tiempoMaximoMs: number,
  memoriaMaximaMb: number,
): Promise<unknown> {
  // Desde el código fuente (pruebas, CLI con tsx) el hilo también es TypeScript.
  const fuente = import.meta.url.endsWith('.ts');
  const hilo = new Worker(new URL(fuente ? './hilo.ts' : './hilo.js', import.meta.url), {
    workerData: pedido,
    // Sin las variables del proceso. Con tsx, sin su caché: sin TEMP la escribiría en "undefined/".
    env: fuente ? { TSX_DISABLE_CACHE: '1' } : {},
    execArgv: fuente ? ['--import', 'tsx'] : [],
    resourceLimits: {
      maxOldGenerationSizeMb: memoriaMaximaMb,
      // La generación joven, mucho menor que la vieja (si no, el tope real casi se duplica).
      maxYoungGenerationSizeMb: Math.min(32, Math.floor(memoriaMaximaMb / 8)),
      stackSizeMb: 4,
    },
  });
  return new Promise((resolve, reject) => {
    let terminado = false;
    const terminar = (accion: () => void) => {
      if (terminado) return;
      terminado = true;
      clearTimeout(reloj);
      void hilo.terminate();
      accion();
    };
    const reloj = setTimeout(() => {
      terminar(() =>
        reject(
          new ArchivoInvalidoError(
            'El archivo tardó demasiado en analizarse: revise que sea la plantilla correcta.',
          ),
        ),
      );
    }, tiempoMaximoMs);
    hilo.once('message', (respuesta: Respuesta) => {
      terminar(() => {
        if (respuesta.ok) resolve(respuesta.resultado);
        else {
          const crear = ERRORES.get(respuesta.nombre);
          reject(
            crear
              ? crear(respuesta.mensaje)
              : new Error('No se pudo analizar el archivo.', {
                  cause: { tipo: respuesta.tipo ?? 'desconocido' },
                }),
          );
        }
      });
    });
    hilo.once('error', (error: Error & { code?: string }) => {
      terminar(() =>
        reject(
          error.code === 'ERR_WORKER_OUT_OF_MEMORY'
            ? new ArchivoInvalidoError('El archivo necesita demasiada memoria para analizarse.')
            : // Solo el código: el mensaje y la pila pueden traer texto del archivo.
              new Error('No se pudo analizar el archivo.', { cause: { code: error.code } }),
        ),
      );
    });
    hilo.once('exit', () => {
      terminar(() => reject(new Error('El análisis terminó sin resultado.')));
    });
  });
}
