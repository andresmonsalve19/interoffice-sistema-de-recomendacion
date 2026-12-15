/**
 * Revisa un Excel de clientes con el lector de la plantilla, sin escribir en la BD.
 * Uso: pnpm --filter @interoffice/importacion clientes:revisar <archivo.xlsx>
 *
 * Solo imprime conteos y la fila + el problema: nunca documentos, nombres ni correos (Ley 1581),
 * así la salida se puede pegar en un reporte o en un ticket. Sale con código 1 si hay errores.
 */
import { readFileSync } from 'node:fs';
import { leerClientesAislado } from '../aislado/aislado.js';
import { escribir } from './terminal.js';

async function main() {
  const [ruta] = process.argv.slice(2);
  if (!ruta) throw new Error('Uso: clientes:revisar <archivo.xlsx>');
  const { filas, errores, avisos } = await leerClientesAislado(readFileSync(ruta));
  const donde = (fila: number | null) => (fila === null ? 'archivo' : `fila ${fila}`);
  for (const p of errores) escribir(`Error (${donde(p.fila)}): ${p.mensaje}`);
  for (const p of avisos) escribir(`Aviso (${donde(p.fila)}): ${p.mensaje}`);
  const porLista = new Map<number, number>();
  for (const f of filas) porLista.set(f.lista, (porLista.get(f.lista) ?? 0) + 1);
  escribir(
    // Sin el nombre de la hoja: lo escribe quien arma el archivo y puede tener datos personales.
    `${filas.length} clientes válidos ` +
      `(${[...porLista].map(([l, n]) => `lista ${l}: ${n}`).join(', ') || 'ninguno'}), ` +
      `${errores.length} errores, ${avisos.length} avisos.`,
  );
  if (errores.length > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  escribir(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
