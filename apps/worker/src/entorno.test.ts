import { describe, expect, it } from 'vitest';
import {
  CORREO_REMITENTE_DESARROLLO,
  leerEntorno,
  leerEntornoCorreo,
  leerEntornoEmbeddings,
  leerEntornoImportaciones,
  SMTP_URL_DESARROLLO,
} from './entorno.js';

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

  it('el correo usa Mailpit fuera de producción y exige TLS en un servidor real', () => {
    const url = 'postgresql://u:p@db:5432/x';
    const desarrollo = leerEntornoCorreo({ DATABASE_URL: url });
    expect(desarrollo.SMTP_URL).toBe(SMTP_URL_DESARROLLO);
    expect(desarrollo.CORREO_REMITENTE).toBe(CORREO_REMITENTE_DESARROLLO);
    expect(desarrollo.SMTP_EXIGE_TLS).toBe(false);
    expect(
      leerEntornoCorreo({ DATABASE_URL: url, SMTP_URL: 'smtp://mailpit:1025' }).SMTP_EXIGE_TLS,
    ).toBe(false);
    expect(
      leerEntornoCorreo({ DATABASE_URL: url, SMTP_URL: 'smtp://u:p@smtp.ejemplo.com:587' })
        .SMTP_EXIGE_TLS,
    ).toBe(true);
  });

  it('en producción, Mailpit sin TLS solo con SMTP_SIN_TLS_LOCAL=si', () => {
    const base = {
      DATABASE_URL: 'postgresql://u:p@db:5432/x',
      NODE_ENV: 'production',
      SMTP_URL: 'smtp://mailpit:1025',
      CORREO_REMITENTE: 'Interoffice <no-responder@ejemplo.co>',
    };
    expect(leerEntornoCorreo(base).SMTP_EXIGE_TLS).toBe(true);
    expect(leerEntornoCorreo({ ...base, SMTP_SIN_TLS_LOCAL: 'si' }).SMTP_EXIGE_TLS).toBe(false);
  });

  it('en producción exige el servidor y el remitente, sin mostrar la URL', () => {
    const url = 'postgresql://u:p@db:5432/x';
    expect(() => leerEntornoCorreo({ DATABASE_URL: url, NODE_ENV: 'production' })).toThrow(
      /SMTP_URL.*CORREO_REMITENTE|CORREO_REMITENTE.*SMTP_URL/,
    );
    expect(() =>
      leerEntornoCorreo({ DATABASE_URL: url, SMTP_URL: 'http://u:clave@smtp.ejemplo.com' }),
    ).toThrow(/^(?!.*clave).*SMTP_URL/);
    expect(() =>
      leerEntornoCorreo({ DATABASE_URL: url, CORREO_REMITENTE: 'a@b.co\r\nBcc: x@y.co' }),
    ).toThrow(/CORREO_REMITENTE/);
  });
});
