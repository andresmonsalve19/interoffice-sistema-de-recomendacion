/**
 * Convierte los dos Excel de listas de Interoffice en el CSV de context/data (tarea 2.3).
 * Uso: pnpm --filter @interoffice/importacion listas:csv <lista1.xlsx> <lista2.xlsx> > salida.csv
 * Errores y avisos van a stderr; sale con código 1 si hay errores.
 */
import { readFileSync } from 'node:fs';
import { combinarListas, listasACsv } from '../listas/combinar.js';
import { leerListaPrecios, type Problema } from '../listas/leer-lista.js';
import { escribir } from './terminal.js';

async function main() {
  const [ruta1, ruta2] = process.argv.slice(2);
  if (!ruta1 || !ruta2) throw new Error('Uso: listas:csv <lista1.xlsx> <lista2.xlsx>');
  const l1 = await leerListaPrecios(readFileSync(ruta1));
  const l2 = await leerListaPrecios(readFileSync(ruta2));
  const { filas, errores } = combinarListas(l1, l2);

  const reportar = (titulo: string, problemas: Problema[]) => {
    for (const p of problemas)
      escribir(`${titulo}${p.fila ? ` (fila ${p.fila})` : ''}: ${p.mensaje}`);
  };
  reportar('Aviso lista 1', l1.avisos);
  reportar('Error lista 1', l1.errores);
  reportar('Error lista 2', l2.errores);
  reportar('Error', errores);
  if (l1.errores.length + l2.errores.length + errores.length > 0) {
    process.exitCode = 1;
    return;
  }
  process.stdout.write(listasACsv(filas));
  // Hoja y título de cada archivo: así se nota si se pasaron en el orden equivocado.
  escribir(`${filas.length} ítems.`);
  escribir(`Lista 1: hoja "${l1.hoja}", ${l1.titulo || '(sin título)'}`);
  escribir(`Lista 2: hoja "${l2.hoja}", ${l2.titulo || '(sin título)'}`);
}

main().catch((error: unknown) => {
  escribir(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
