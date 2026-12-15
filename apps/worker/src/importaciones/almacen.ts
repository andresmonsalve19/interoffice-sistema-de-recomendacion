/**
 * Los archivos subidos, en el volumen que comparten la API (escribe) y este worker (lee y
 * borra). Solo se aceptan nombres que la API genera (`NOMBRE_ARCHIVO_IMPORTACION`): un nombre
 * de la BD nunca se usa como ruta sin revisarlo.
 */
import { createHash } from 'node:crypto';
import { open, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { NOMBRE_ARCHIVO_IMPORTACION, TOPE_ARCHIVO_IMPORTACION } from '@interoffice/shared';

export class ArchivoNoDisponibleError extends Error {
  override readonly name = 'ArchivoNoDisponibleError';
}

function ruta(dir: string, nombre: string): string {
  if (!NOMBRE_ARCHIVO_IMPORTACION.test(nombre)) {
    throw new ArchivoNoDisponibleError('El nombre del archivo no es válido.');
  }
  return join(dir, nombre);
}

/** Lee el archivo y comprueba que sea el que se subió (SHA-256). */
export async function leerArchivo(dir: string, nombre: string, sha256: string): Promise<Buffer> {
  let contenido: Buffer;
  try {
    const archivo = await open(ruta(dir, nombre), 'r');
    try {
      const { size } = await archivo.stat();
      if (size > TOPE_ARCHIVO_IMPORTACION) {
        throw new ArchivoNoDisponibleError('El archivo es más grande de lo permitido.');
      }
      contenido = await archivo.readFile();
    } finally {
      await archivo.close();
    }
  } catch (error) {
    if (error instanceof ArchivoNoDisponibleError) throw error;
    throw new ArchivoNoDisponibleError('El archivo ya no está disponible: súbalo otra vez.');
  }
  if (createHash('sha256').update(contenido).digest('hex') !== sha256) {
    throw new ArchivoNoDisponibleError('El archivo cambió después de subirlo: súbalo otra vez.');
  }
  return contenido;
}

/** Borra el archivo; si ya no está, no pasa nada. */
export async function borrarArchivo(dir: string, nombre: string): Promise<void> {
  await rm(ruta(dir, nombre), { force: true });
}

/**
 * Borra los archivos que ningún job en curso usa y que tienen más de `antesDe` (la API escribe
 * el archivo un momento antes de crear su job). Devuelve cuántos borró.
 */
export async function borrarHuerfanos(
  dir: string,
  enUso: ReadonlySet<string>,
  antesDe: Date,
): Promise<number> {
  let borrados = 0;
  for (const nombre of await readdir(dir)) {
    if (!NOMBRE_ARCHIVO_IMPORTACION.test(nombre) || enUso.has(nombre)) continue;
    const { mtime } = await stat(join(dir, nombre)).catch(() => ({ mtime: new Date() }));
    if (mtime < antesDe) {
      await rm(join(dir, nombre), { force: true });
      borrados++;
    }
  }
  return borrados;
}
