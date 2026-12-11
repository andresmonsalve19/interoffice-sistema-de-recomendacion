/**
 * Escribe las plantillas descargables (tarea 2.4) en una carpeta, para revisarlas en Excel.
 * Uso: pnpm --filter @interoffice/importacion plantillas <carpeta>
 * No sobrescribe archivos que ya existan.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { crearPlantilla, PLANTILLAS } from '../plantillas/plantillas.js';
import { escribir } from './terminal.js';

async function main() {
  const [carpeta] = process.argv.slice(2);
  if (!carpeta) throw new Error('Uso: plantillas <carpeta>');
  const destino = resolve(carpeta);
  mkdirSync(destino, { recursive: true });
  for (const plantilla of Object.values(PLANTILLAS)) {
    const ruta = join(destino, plantilla.archivo);
    writeFileSync(ruta, await crearPlantilla(plantilla), { flag: 'wx' });
    escribir(`Escrita ${ruta}`);
  }
}

main().catch((error: unknown) => {
  escribir(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
