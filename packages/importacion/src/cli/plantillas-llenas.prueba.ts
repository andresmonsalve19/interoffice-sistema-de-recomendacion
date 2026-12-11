/**
 * Escribe las plantillas llenas con datos ficticios (context/12 B17), para abrirlas y guardarlas
 * en Excel de escritorio. Instrucciones: pruebas/plantillas-guardadas/README.md.
 * Uso: pnpm --filter @interoffice/importacion plantillas:llenas <carpeta>
 * No sobrescribe archivos que ya existan.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { crearPlantillaLlena, PLANTILLAS_LLENAS } from '../plantillas/llenas.prueba.js';
import { escribir } from './terminal.js';

async function main() {
  const [carpeta] = process.argv.slice(2);
  if (!carpeta) throw new Error('Uso: plantillas:llenas <carpeta>');
  const destino = resolve(carpeta);
  mkdirSync(destino, { recursive: true });
  for (const llena of Object.values(PLANTILLAS_LLENAS)) {
    const ruta = join(destino, llena.archivo);
    writeFileSync(ruta, await crearPlantillaLlena(llena), { flag: 'wx' });
    escribir(`Escrita ${ruta}`);
  }
}

main().catch((error: unknown) => {
  escribir(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
