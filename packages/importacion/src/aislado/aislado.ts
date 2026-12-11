/**
 * Análisis de un Excel en un hilo aparte (docs/03 §9). Los lectores son síncronos en su mayor
 * parte: un tiempo límite de la cola (pg-boss) no detiene código que no cede el control, y un
 * archivo hostil que pase la revisión podría bloquear el proceso o agotar su memoria. Aquí:
 *
 * - El lector corre en un `worker_thread` con tope de memoria (`resourceLimits`) y sin las
 *   variables de entorno del proceso (secretos).
 * - Al vencer el tiempo el hilo se termina (`terminate()`), aunque esté en un bucle.
 * - Del hilo solo vuelve el resultado, o el nombre y el mensaje de un error propio (textos fijos,
 *   sin datos del archivo). Nunca `cause` ni la pila.
 *
 * La API y el worker deben usar estas funciones, no los lectores directamente.
 */
import { Worker } from 'node:worker_threads';
import {
  FormatoClientesError,
  type ClientesLeidos,
  type OpcionesClientes,
} from '../clientes/leer-clientes.js';
import { FormatoListaError, type ListaLeida } from '../listas/leer-lista.js';
import { ArchivoInvalidoError } from '../xlsx/archivo.js';
import { FormatoExcelError, type OpcionesLectura } from '../xlsx/libro.js';

export interface OpcionesAislamiento {
  /** Tiempo máximo del análisis, arranque del hilo incluido. Por defecto 60 s (docs/03 §9). */
  tiempoMaximoMs?: number;
  /**
   * Memoria máxima del hilo (montículo de objetos viejos). Por defecto 512 MB; mínimo 64, porque
   * con menos V8 no alcanza ni a arrancar el hilo y termina el proceso entero.
   */
  memoriaMaximaMb?: number;
}

/** Lo que recibe el hilo (`hilo.ts`). */
export type Pedido =
  | { tipo: 'clientes'; archivo: Uint8Array; opciones: OpcionesClientes }
  | { tipo: 'lista'; archivo: Uint8Array; opciones: OpcionesLectura };

/** Lo que devuelve el hilo. */
export type Respuesta =
  { ok: true; resultado: unknown } | { ok: false; nombre: string; mensaje: string };

export function leerClientesAislado(
  archivo: Uint8Array,
  opciones: OpcionesClientes = {},
  aislamiento: OpcionesAislamiento = {},
): Promise<ClientesLeidos> {
  return enHilo({ tipo: 'clientes', archivo, opciones }, aislamiento) as Promise<ClientesLeidos>;
}

export function leerListaPreciosAislado(
  archivo: Uint8Array,
  opciones: OpcionesLectura = {},
  aislamiento: OpcionesAislamiento = {},
): Promise<ListaLeida> {
  return enHilo({ tipo: 'lista', archivo, opciones }, aislamiento) as Promise<ListaLeida>;
}

/** Los errores que el hilo puede devolver por su nombre; cualquier otro llega como genérico. */
const ERRORES: Record<string, (mensaje: string) => Error> = {
  ArchivoInvalidoError: (m) => new ArchivoInvalidoError(m),
  FormatoExcelError: (m) => new FormatoExcelError(m),
  FormatoClientesError: (m) => new FormatoClientesError(m),
  FormatoListaError: (m) => new FormatoListaError(m),
};

const MEMORIA_MINIMA_MB = 64;

function enHilo(
  pedido: Pedido,
  { tiempoMaximoMs = 60_000, memoriaMaximaMb = 512 }: OpcionesAislamiento,
): Promise<unknown> {
  if (!(memoriaMaximaMb >= MEMORIA_MINIMA_MB) || !(tiempoMaximoMs > 0)) {
    return Promise.reject(
      new RangeError(`La memoria mínima es ${MEMORIA_MINIMA_MB} MB y el tiempo debe ser positivo.`),
    );
  }
  // Desde el código fuente (pruebas, CLI con tsx) el hilo también es TypeScript.
  const fuente = import.meta.url.endsWith('.ts');
  const hilo = new Worker(new URL(fuente ? './hilo.ts' : './hilo.js', import.meta.url), {
    workerData: pedido,
    // Sin las variables del proceso. Con tsx, sin su caché: sin TEMP la escribiría en "undefined/".
    env: fuente ? { TSX_DISABLE_CACHE: '1' } : {},
    execArgv: fuente ? ['--import', 'tsx'] : [],
    resourceLimits: {
      maxOldGenerationSizeMb: memoriaMaximaMb,
      maxYoungGenerationSizeMb: 64,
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
          const crear = ERRORES[respuesta.nombre];
          reject(crear ? crear(respuesta.mensaje) : new Error('No se pudo analizar el archivo.'));
        }
      });
    });
    hilo.once('error', (error: Error & { code?: string }) => {
      terminar(() =>
        reject(
          error.code === 'ERR_WORKER_OUT_OF_MEMORY'
            ? new ArchivoInvalidoError('El archivo necesita demasiada memoria para analizarse.')
            : new Error('No se pudo analizar el archivo.', { cause: error }),
        ),
      );
    });
    hilo.once('exit', () => {
      terminar(() => reject(new Error('El análisis terminó sin resultado.')));
    });
  });
}
