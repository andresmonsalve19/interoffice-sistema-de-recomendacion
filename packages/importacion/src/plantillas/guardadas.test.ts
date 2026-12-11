/**
 * Prueba de regresión con plantillas guardadas en Excel de escritorio (context/12 B17). La
 * importación es muy estricta con el formato del archivo (ADR-004) y en CI todos los demás .xlsx
 * los arma exceljs: estas son las únicas que escribe Excel. Cada una debe leerse igual que la que
 * arma el código con los mismos datos. Mientras el usuario no las guarde, esa parte se omite.
 */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { leerClientes } from '../clientes/leer-clientes.js';
import { leerListaPrecios } from '../listas/leer-lista.js';
import { leerStock } from '../stock/leer-stock.js';
import { extraerPartes } from '../xlsx/archivo.js';
import {
  crearPlantillaLlena,
  HOY_PLANTILLAS_LLENAS,
  PLANTILLAS_LLENAS,
  type PlantillaLlena,
} from './llenas.prueba.js';

const CARPETA = new URL('../../pruebas/plantillas-guardadas/', import.meta.url);

const LECTORES: Record<keyof typeof PLANTILLAS_LLENAS, (archivo: Uint8Array) => Promise<unknown>> =
  {
    clientes: (archivo) => leerClientes(archivo),
    lista: (archivo) => leerListaPrecios(archivo),
    stock: (archivo) => leerStock(archivo, { hoy: HOY_PLANTILLAS_LLENAS }),
  };

const casos = Object.entries(PLANTILLAS_LLENAS).map(([tipo, llena]: [string, PlantillaLlena]) => ({
  tipo: tipo as keyof typeof PLANTILLAS_LLENAS,
  llena,
  ruta: new URL(llena.archivo, CARPETA),
}));

describe('plantillas llenas armadas por el código', () => {
  it('clientes: se leen sin errores ni avisos', async () => {
    const leidos = await leerClientes(await crearPlantillaLlena(PLANTILLAS_LLENAS.clientes));
    expect(leidos.errores).toEqual([]);
    expect(leidos.avisos).toEqual([]);
    expect(leidos.filas.map((f) => [f.documento, f.dv, f.nombre, f.lista])).toEqual([
      ['999000001', 2, 'ALMACÉN PROFESIONAL', 2],
      ['9990000001', null, 'ANDRÉS MORALES', 1],
      ['999000002', 1, 'COMERCIAL DEL CARIBE', 1],
      ['9990000003', null, 'DANIEL CASTRO', 1],
      ['999000008', 3, 'DISEÑO CORPORATIVO', 2],
    ]);
  });

  it('lista: secciones, paquete y adicional sin código', async () => {
    const lista = await leerListaPrecios(await crearPlantillaLlena(PLANTILLAS_LLENAS.lista));
    expect(lista.errores).toEqual([]);
    expect(lista.avisos.map((a) => a.fila)).toEqual([8]);
    expect(lista.filas.map((f) => [f.fila, f.seccion, f.codigo, f.precio, f.paquete])).toEqual([
      [3, 'SILLAS DE EJEMPLO', '000-0000-000001', 100000, null],
      [4, 'SILLAS DE EJEMPLO', '000-0000-000002', 1250000, null],
      [5, 'SILLAS DE EJEMPLO', '000-0000-000003', 50000, 'PAQ-E5-6'],
      [6, 'SILLAS DE EJEMPLO', '000-0000-000004', null, 'PAQ-E5-6'],
      [8, 'ADICIONALES DE EJEMPLO', null, 15000, null],
    ]);
  });

  it('stock: los cuatro estados, con fecha y sin ella', async () => {
    const stock = await leerStock(await crearPlantillaLlena(PLANTILLAS_LLENAS.stock), {
      hoy: HOY_PLANTILLAS_LLENAS,
    });
    expect(stock.errores).toEqual([]);
    // PROXIMAMENTE sin fecha: aviso (context/12 B19).
    expect(stock.avisos.map((a) => a.fila)).toEqual([5]);
    expect(stock.filas.map((f) => [f.codigo, f.stock, f.estado, f.disponibleDesde])).toEqual([
      ['000-0000-000001', 12, 'DISPONIBLE', null],
      ['000-0000-000002', 0, 'AGOTADO', null],
      ['000-0000-000003', 0, 'PROXIMAMENTE', '2027-02-01'],
      ['000-0000-000004', 0, 'PROXIMAMENTE', null],
      [null, null, 'NO_APLICA', null],
    ]);
  });
});

/** Lo que el archivo dice de quien lo guardó (vacío si nada). */
function datosPersonales(archivo: Uint8Array): string[] {
  const partes = extraerPartes(archivo);
  const xml = (nombre: string) => {
    const datos = partes.get(nombre);
    return datos ? new TextDecoder().decode(datos) : '';
  };
  const valor = (texto: string, elemento: string) =>
    new RegExp(`<${elemento}>([^<]*)</${elemento}>`).exec(texto)?.[1] ?? '';
  const hallados: string[] = [];
  const core = xml('docProps/core.xml');
  for (const campo of ['dc:creator', 'cp:lastModifiedBy']) {
    // "Comercializadora Interoffice" lo pone la plantilla y "Unknown", exceljs.
    if (!['', 'Comercializadora Interoffice', 'Unknown'].includes(valor(core, campo))) {
      hallados.push(campo);
    }
  }
  const app = xml('docProps/app.xml');
  for (const campo of ['Company', 'Manager']) if (valor(app, campo) !== '') hallados.push(campo);
  if (/absPath/.test(xml('xl/workbook.xml'))) hallados.push('ruta del archivo (absPath)');
  for (const nombre of partes.keys()) {
    if (/^(docProps\/custom\.xml|xl\/persons\/|xl\/comments|xl\/threadedComments\/)/.test(nombre)) {
      hallados.push(nombre);
    }
  }
  return hallados;
}

describe('plantillas llenas guardadas en Excel de escritorio (B17)', () => {
  for (const { tipo, llena, ruta } of casos) {
    it.skipIf(!existsSync(ruta))(`${llena.archivo}: se lee igual que la del código`, async () => {
      const guardada = new Uint8Array(readFileSync(ruta));
      const leer = LECTORES[tipo];
      expect(await leer(guardada)).toEqual(await leer(await crearPlantillaLlena(llena)));
    });

    it.skipIf(!existsSync(ruta))(`${llena.archivo}: no trae datos personales`, () => {
      // Excel guarda quién creó o modificó el archivo, la empresa, la ruta local (con el usuario
      // de Windows) y, en algunas cuentas, etiquetas de confidencialidad. Antes de versionarlo se
      // quitan con "Inspeccionar documento" (README de la carpeta). Ley 1581.
      expect(datosPersonales(new Uint8Array(readFileSync(ruta)))).toEqual([]);
    });
  }
});
