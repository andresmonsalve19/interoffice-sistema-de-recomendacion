import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Regla del panel (docs/03 §17): `proxy.ts` no revisa la sesión, así que nada detrás del login
 * se genera en el servidor con datos. Las páginas son de cliente y piden todo a la API con la
 * cookie; los layouts solo envuelven y dan el título.
 */
const PANEL = join(import.meta.dirname, '(panel)');

function archivos(carpeta: string): string[] {
  return readdirSync(carpeta, { withFileTypes: true }).flatMap((entrada) => {
    const ruta = join(carpeta, entrada.name);
    return entrada.isDirectory() ? archivos(ruta) : [ruta];
  });
}

const todos = archivos(PANEL);
const paginas = todos.filter((ruta) => /[\\/]page\.tsx$/.test(ruta));
const layouts = todos.filter((ruta) => /[\\/](layout|template|loading|error)\.tsx$/.test(ruta));
const rutasServidor = todos.filter((ruta) => /[\\/]route\.ts$/.test(ruta));

describe('estructura del panel', () => {
  it('hay páginas que revisar', () => {
    expect(paginas.length).toBeGreaterThan(0);
  });

  it.each(paginas)('%s es de cliente', (ruta) => {
    expect(readFileSync(ruta, 'utf8').trimStart()).toMatch(/^['"]use client['"];/);
  });

  it.each(layouts)('%s no trae datos en el servidor', (ruta) => {
    const texto = readFileSync(ruta, 'utf8');
    if (/^['"]use client['"];/.test(texto.trimStart())) return;
    expect(texto).not.toMatch(/\basync\b/);
    expect(texto).not.toMatch(/\bfetch\s*\(/);
    expect(texto).not.toMatch(/next\/headers|\bcookies\s*\(|\bheaders\s*\(/);
    expect(texto).not.toMatch(/@interoffice\//);
    expect(texto).not.toMatch(/generateMetadata/);
  });

  it('no hay rutas de servidor detrás del login', () => {
    expect(rutasServidor).toEqual([]);
  });
});
