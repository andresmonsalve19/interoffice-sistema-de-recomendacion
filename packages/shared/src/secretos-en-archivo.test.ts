import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { leerSecretosDeArchivos } from './secretos-en-archivo.js';

const carpeta = mkdtempSync(join(tmpdir(), 'secretos-'));
afterAll(() => rmSync(carpeta, { recursive: true, force: true }));

function archivo(nombre: string, contenido: string | Buffer): string {
  const ruta = join(carpeta, nombre);
  writeFileSync(ruta, contenido);
  return ruta;
}

describe('leerSecretosDeArchivos', () => {
  it('pone el valor del archivo sin el salto de línea final y quita la variable _FILE', () => {
    const resultado = leerSecretosDeArchivos(
      { CLAVE_FILE: archivo('clave', 'secreto\n'), OTRA: 'igual' },
      ['CLAVE'],
    );
    expect(resultado).toEqual({ CLAVE: 'secreto', OTRA: 'igual' });
  });

  it('acepta un salto de línea de Windows al final', () => {
    const resultado = leerSecretosDeArchivos({ CLAVE_FILE: archivo('crlf', 'secreto\r\n') }, [
      'CLAVE',
    ]);
    expect(resultado['CLAVE']).toBe('secreto');
  });

  it('deja intactas las variables que no vienen por archivo', () => {
    const variables = { CLAVE: 'en-el-entorno' };
    expect(leerSecretosDeArchivos(variables, ['CLAVE', 'OTRA'])).toEqual(variables);
  });

  it('no cambia el objeto que recibe', () => {
    const variables = { CLAVE_FILE: archivo('copia', 'secreto') };
    leerSecretosDeArchivos(variables, ['CLAVE']);
    expect(variables).toEqual({ CLAVE_FILE: join(carpeta, 'copia') });
  });

  it('rechaza las dos formas a la vez', () => {
    expect(() =>
      leerSecretosDeArchivos({ CLAVE: 'a', CLAVE_FILE: archivo('doble', 'b') }, ['CLAVE']),
    ).toThrow('CLAVE y CLAVE_FILE no pueden venir juntas.');
  });

  it('rechaza una ruta relativa, un archivo que no existe, vacío, grande o de varias líneas', () => {
    const leer = (ruta: string) => () => leerSecretosDeArchivos({ CLAVE_FILE: ruta }, ['CLAVE']);
    expect(leer('relativa/clave')).toThrow(/ruta absoluta/);
    expect(leer(join(carpeta, 'no-existe'))).toThrow(/No se pudo leer/);
    expect(leer(archivo('vacio', '\n'))).toThrow(/vacío/);
    expect(leer(archivo('grande', Buffer.alloc(8193, 'a')))).toThrow(/demasiado grande/);
    expect(leer(archivo('lineas', 'uno\ndos\n'))).toThrow(/varias líneas/);
  });

  it('los errores nunca muestran el contenido', () => {
    expect.assertions(1);
    try {
      leerSecretosDeArchivos({ CLAVE: 'valor-secreto', CLAVE_FILE: archivo('x', 'otro-secreto') }, [
        'CLAVE',
      ]);
    } catch (error) {
      expect(String(error)).not.toMatch(/valor-secreto|otro-secreto/);
    }
  });
});
