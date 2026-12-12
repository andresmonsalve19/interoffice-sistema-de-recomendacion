import { describe, expect, it } from 'vitest';
import { leerEntorno, leerEntornoEmbeddings, leerEntornoImportaciones } from './entorno.js';

describe('leerEntorno (worker)', () => {
  it('acepta una URL de PostgreSQL', () => {
    expect(leerEntorno({ DATABASE_URL: 'postgresql://u:p@db:5432/x' }).NODE_ENV).toBe(
      'development',
    );
  });

  it('falla sin DATABASE_URL', () => {
    expect(() => leerEntorno({})).toThrow(/DATABASE_URL/);
  });

  it('el comando de embeddings exige la clave de OpenAI y no la muestra en el error', () => {
    const url = 'postgresql://u:p@db:5432/x';
    expect(() => leerEntornoEmbeddings({ DATABASE_URL: url })).toThrow(/OPENAI_API_KEY/);
    expect(() => leerEntornoEmbeddings({ DATABASE_URL: url, OPENAI_API_KEY: '  ' })).toThrow(
      /OPENAI_API_KEY/,
    );
    expect(
      leerEntornoEmbeddings({ DATABASE_URL: url, OPENAI_API_KEY: 'sk-x' }).OPENAI_API_KEY,
    ).toBe('sk-x');
    const error = (() => {
      try {
        leerEntornoEmbeddings({ DATABASE_URL: 'no-es-url', OPENAI_API_KEY: 'sk-secreta' });
      } catch (e) {
        return e as Error;
      }
    })();
    expect(error?.message).toMatch(/DATABASE_URL/);
    expect(error?.message).not.toContain('sk-secreta');
  });

  it('el proceso de importaciones exige una carpeta absoluta', () => {
    const url = 'postgresql://u:p@db:5432/x';
    expect(() => leerEntornoImportaciones({ DATABASE_URL: url })).toThrow(/IMPORTACIONES_DIR/);
    expect(() =>
      leerEntornoImportaciones({ DATABASE_URL: url, IMPORTACIONES_DIR: 'relativa/carpeta' }),
    ).toThrow(/IMPORTACIONES_DIR/);
    const absoluta =
      process.platform === 'win32' ? 'C:\\datos\\importaciones' : '/datos/importaciones';
    expect(
      leerEntornoImportaciones({ DATABASE_URL: url, IMPORTACIONES_DIR: absoluta })
        .IMPORTACIONES_DIR,
    ).toBe(absoluta);
  });
});
