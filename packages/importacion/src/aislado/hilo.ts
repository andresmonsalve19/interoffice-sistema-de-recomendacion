/** Hilo de `aislado.ts`: analiza un archivo y devuelve el resultado o un error sin detalles. */
import { parentPort, workerData } from 'node:worker_threads';
import { leerClientes } from '../clientes/leer-clientes.js';
import { leerListaPrecios } from '../listas/leer-lista.js';
import { leerStock } from '../stock/leer-stock.js';
import { ArchivoInvalidoError } from '../xlsx/archivo.js';
import { FormatoExcelError } from '../xlsx/libro.js';
import { TIPOS_ERROR_NATIVO, type Pedido, type Respuesta } from './aislado.js';

async function analizar(pedido: Pedido): Promise<Respuesta> {
  try {
    const resultado =
      pedido.tipo === 'clientes'
        ? await leerClientes(pedido.archivo, pedido.opciones)
        : pedido.tipo === 'lista'
          ? await leerListaPrecios(pedido.archivo, pedido.opciones)
          : await leerStock(pedido.archivo, pedido.opciones);
    return { ok: true, resultado };
  } catch (error) {
    // Solo los errores propios, cuyos mensajes son fijos; nunca `cause` ni la pila.
    if (error instanceof ArchivoInvalidoError || error instanceof FormatoExcelError) {
      return { ok: false, nombre: error.name, mensaje: error.message };
    }
    // Fallo inesperado (p. ej. un TypeError de exceljs): solo el tipo, para el log interno.
    const tipo = TIPOS_ERROR_NATIVO.find(
      (t) => error instanceof Error && error.constructor.name === t,
    );
    return {
      ok: false,
      nombre: 'Error',
      mensaje: 'No se pudo analizar el archivo.',
      ...(tipo ? { tipo } : {}),
    };
  }
}

parentPort?.postMessage(await analizar(workerData as Pedido));
