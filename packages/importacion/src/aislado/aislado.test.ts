import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  COLUMNAS_CLIENTES,
  FormatoClientesError,
  leerClientes,
} from '../clientes/leer-clientes.js';
import { crearPlantilla, PLANTILLA_CLIENTES } from '../plantillas/plantillas.js';
import { COLUMNAS_STOCK, FormatoStockError, leerStock } from '../stock/leer-stock.js';
import { ArchivoInvalidoError } from '../xlsx/archivo.js';
import {
  AnalisisOcupadoError,
  leerClientesAislado,
  leerListaPreciosAislado,
  leerStockAislado,
  turno,
} from './aislado.js';

async function clientes(): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('CLIENTES');
  ws.addRow(Object.values(COLUMNAS_CLIENTES));
  ws.addRow(PLANTILLA_CLIENTES.columnas.map((c) => c.ejemplo));
  ws.addRow(['PERSONA NATURAL', 'CC', '10203040', 'N/A', 'ANA', 'no-es-correo', 1]);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

// Cada prueba arranca un hilo con tsx, sin caché: ~4 s sola, pero bajo `turbo test` (todos los
// paquetes en paralelo) el archivo tarda unas 4 veces más y 30 s no alcanzaban.
describe('lectores aislados en un hilo', { timeout: 60_000 }, () => {
  it('devuelven lo mismo que el lector directo', async () => {
    const archivo = await clientes();
    const directo = await leerClientes(archivo);
    expect(directo.filas).toHaveLength(1);
    expect(directo.errores).toHaveLength(1);
    expect(await leerClientesAislado(archivo)).toEqual(directo);
  });

  it('leen el stock igual que el lector directo, con su error propio', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('STOCK');
    ws.addRow(Object.values(COLUMNAS_STOCK));
    ws.addRow(['C-1', 'A', 3, 'DISPONIBLE']);
    ws.addRow(['C-2', 'B', 3, 'AGOTADO']);
    const archivo = new Uint8Array(await wb.xlsx.writeBuffer());
    const directo = await leerStock(archivo, { hoy: '2026-12-11' });
    expect(directo.filas).toHaveLength(1);
    expect(directo.errores).toHaveLength(1);
    expect(await leerStockAislado(archivo, { hoy: '2026-12-11' })).toEqual(directo);
    await expect(leerStockAislado(await crearPlantilla(PLANTILLA_CLIENTES))).rejects.toBeInstanceOf(
      FormatoStockError,
    );
  });

  it('revisan las opciones antes de arrancar el hilo', async () => {
    const archivo = new Uint8Array([1, 2, 3]);
    await expect(leerClientesAislado(archivo, { listas: [] })).rejects.toBeInstanceOf(RangeError);
    await expect(leerStockAislado(archivo, { hoy: 'mañana' })).rejects.toBeInstanceOf(RangeError);
  });

  it('reconstruyen los errores propios, sin la causa', async () => {
    const basura = leerListaPreciosAislado(new Uint8Array([1, 2, 3]));
    await expect(basura).rejects.toBeInstanceOf(ArchivoInvalidoError);
    await expect(basura).rejects.toThrow('No es un archivo .xlsx (Excel 2007 o posterior).');
    const sinEncabezado = leerClientesAislado(
      await crearPlantilla({
        ...PLANTILLA_CLIENTES,
        columnas: PLANTILLA_CLIENTES.columnas.slice(1),
      }),
    );
    const error: unknown = await sinEncabezado.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(FormatoClientesError);
    expect((error as Error).cause).toBeUndefined();
  });

  it('terminan el hilo al vencer el tiempo', async () => {
    await expect(leerClientesAislado(await clientes(), {}, { tiempoMaximoMs: 1 })).rejects.toThrow(
      'El archivo tardó demasiado en analizarse: revise que sea la plantilla correcta.',
    );
  });

  it('no aceptan un tope de memoria con el que V8 terminaría el proceso entero', async () => {
    // Con muy poca memoria el hilo ni arranca y V8 cierra el proceso, no solo el hilo. (Un archivo
    // en los topes de prepararXlsx cabe en 64 MB; el tope de 512 MB es un margen.)
    for (const memoriaMaximaMb of [2, 127]) {
      await expect(leerClientesAislado(await clientes(), {}, { memoriaMaximaMb })).rejects.toThrow(
        RangeError,
      );
    }
  });

  // Cinco análisis de dos en dos son tres tandas de hilos seguidas: el triple de plazo.
  it(
    'analizan como mucho dos archivos a la vez y atienden a todos',
    { timeout: 180_000 },
    async () => {
      const archivo = await clientes();
      const resultados = await Promise.all(
        Array.from({ length: 5 }, () => leerClientesAislado(archivo)),
      );
      expect(resultados.map((r) => r.filas.length)).toEqual([1, 1, 1, 1, 1]);
    },
  );

  it('da dos turnos a la vez, pasa el turno al siguiente y deja esperar como mucho a 8', async () => {
    const primero = await turno();
    const segundo = await turno();
    let tercero: (() => void) | null = null;
    const esperaTercero = turno().then((liberar) => (tercero = liberar));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(tercero).toBeNull();
    primero();
    await esperaTercero;
    expect(tercero).not.toBeNull();

    const esperas = Array.from({ length: 8 }, () => turno());
    await expect(turno()).rejects.toThrow(AnalisisOcupadoError);
    segundo();
    tercero!();
    // Cada uno, al liberar, le pasa el turno al siguiente: todos terminan.
    for (const espera of esperas) (await espera)();
    const otro = await turno();
    otro();
  });
});
