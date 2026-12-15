/**
 * Revisa un Excel de stock con el lector de la plantilla, sin escribir en la BD. Si se da también
 * un Excel de lista de precios, cruza cada fila de stock con los productos de esa lista.
 * Uso: pnpm --filter @interoffice/importacion stock:revisar <stock.xlsx> [lista.xlsx]
 *
 * Sale con código 1 si hay errores.
 */
import { readFileSync } from 'node:fs';
import { leerListaPreciosAislado, leerStockAislado } from '../aislado/aislado.js';
import { cruzarStock } from '../stock/cruzar.js';
import type { Problema } from '../xlsx/libro.js';
import { escribir } from './terminal.js';

async function main() {
  const [rutaStock, rutaLista] = process.argv.slice(2);
  if (!rutaStock) throw new Error('Uso: stock:revisar <stock.xlsx> [lista.xlsx]');
  const { filas, errores, avisos } = await leerStockAislado(readFileSync(rutaStock));
  const cruce = { errores: [] as Problema[], avisos: [] as Problema[] };
  if (rutaLista) {
    const lista = await leerListaPreciosAislado(readFileSync(rutaLista));
    if (lista.errores.length > 0) {
      escribir(`La lista tiene ${lista.errores.length} errores: revísela con listas:csv.`);
    }
    Object.assign(cruce, cruzarStock(filas, lista.filas));
  }
  const donde = (fila: number | null) => (fila === null ? 'archivo' : `fila ${fila}`);
  for (const p of [...errores, ...cruce.errores]) {
    escribir(`Error (${donde(p.fila)}): ${p.mensaje}`);
  }
  for (const p of [...avisos, ...cruce.avisos]) {
    escribir(`Aviso (${donde(p.fila)}): ${p.mensaje}`);
  }
  const porEstado = new Map<string, number>();
  for (const f of filas) porEstado.set(f.estado, (porEstado.get(f.estado) ?? 0) + 1);
  const totalErrores = errores.length + cruce.errores.length;
  escribir(
    `${filas.length} filas válidas ` +
      `(${[...porEstado].map(([e, n]) => `${e}: ${n}`).join(', ') || 'ninguna'}), ` +
      `${totalErrores} errores, ${avisos.length + cruce.avisos.length} avisos.`,
  );
  if (totalErrores > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  escribir(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
