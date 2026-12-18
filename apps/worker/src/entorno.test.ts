import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  CORREO_REMITENTE_DESARROLLO,
  leerEntorno,
  leerEntornoCorreo,
  leerEntornoCostos,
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
    expect(desarrollo.CORREO_RESPUESTAS).toBe('comercial@interoffice.com.co');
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

  it('SENTRY_DSN y VERSION_APP (8.5): vacías cuentan como ausentes y se validan', () => {
    const url = 'postgresql://u:p@localhost:5432/db';
    const dsn = 'https://abc123def456@o1.ingest.sentry.io/42';
    const vacias = leerEntornoCorreo({ DATABASE_URL: url, SENTRY_DSN: '', VERSION_APP: '' });
    expect(vacias.SENTRY_DSN).toBe(undefined);
    expect(vacias.VERSION_APP).toBe(undefined);
    const llenas = leerEntornoCorreo({
      DATABASE_URL: url,
      SENTRY_DSN: dsn,
      VERSION_APP: 'abc1234',
    });
    expect([llenas.SENTRY_DSN, llenas.VERSION_APP]).toEqual([dsn, 'abc1234']);
    expect(() => leerEntornoCorreo({ DATABASE_URL: url, SENTRY_DSN: 'http://a@b.co/1' })).toThrow(
      /SENTRY_DSN/,
    );
    expect(() => leerEntornoCorreo({ DATABASE_URL: url, VERSION_APP: 'v 1' })).toThrow(
      /VERSION_APP/,
    );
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

  it('CORREO_RESPUESTAS (context/12 C3): opcional, vacía va a comercial y se valida', () => {
    const url = 'postgresql://u:p@localhost:5432/db';
    expect(
      leerEntornoCorreo({ DATABASE_URL: url, CORREO_RESPUESTAS: 'pruebas@ejemplo.co' })
        .CORREO_RESPUESTAS,
    ).toBe('pruebas@ejemplo.co');
    expect(leerEntornoCorreo({ DATABASE_URL: url, CORREO_RESPUESTAS: '' }).CORREO_RESPUESTAS).toBe(
      'comercial@interoffice.com.co',
    );
    for (const malo of ['no-es-correo', 'a@b.co\r\nBcc: x@y.co', 'Nombre <a@b.co>']) {
      expect(() => leerEntornoCorreo({ DATABASE_URL: url, CORREO_RESPUESTAS: malo })).toThrow(
        /CORREO_RESPUESTAS/,
      );
    }
  });

  it('KUMA_PUSH_RETENCION (ADR-037): vacía la apaga; de la URL queda la ficha, sin mostrarla', () => {
    const url = 'postgresql://u:p@localhost:5432/db';
    const vacia = leerEntornoCorreo({ DATABASE_URL: url, KUMA_PUSH_RETENCION: '', KUMA_URL: '' });
    expect([vacia.KUMA_PUSH_RETENCION, vacia.KUMA_URL]).toEqual([undefined, undefined]);
    const llena = leerEntornoCorreo({
      DATABASE_URL: url,
      KUMA_PUSH_RETENCION: 'https://monitor.example.test/api/push/Ficha_1234?status=up&msg=OK',
      KUMA_URL: 'http://localhost:3001',
    });
    expect([llena.KUMA_PUSH_RETENCION, llena.KUMA_URL]).toEqual([
      'Ficha_1234',
      'http://localhost:3001',
    ]);
    expect(vacia.KUMA_PUSH_RETENCION_MALA).toBe(false);
    expect(llena.KUMA_PUSH_RETENCION_MALA).toBe(false);
    // Mal pegada: el worker arranca con el aviso apagado y lo dice, sin repetir la ficha.
    const mala = leerEntornoCorreo({
      DATABASE_URL: url,
      KUMA_PUSH_RETENCION: 'ficha mala, secreta!',
    });
    expect([mala.KUMA_PUSH_RETENCION, mala.KUMA_PUSH_RETENCION_MALA]).toEqual([undefined, true]);
    expect(() => leerEntornoCorreo({ DATABASE_URL: url, KUMA_URL: 'file:///etc/passwd' })).toThrow(
      /KUMA_URL/,
    );
  });

  it('KUMA_PUSH_CORREOS (ADR-049): igual que la del borrado, sin mostrar la ficha', () => {
    const url = 'postgresql://u:p@localhost:5432/db';
    expect(leerEntornoCorreo({ DATABASE_URL: url, KUMA_PUSH_CORREOS: '' })).toMatchObject({
      KUMA_PUSH_CORREOS: undefined,
      KUMA_PUSH_CORREOS_MALA: false,
    });
    expect(
      leerEntornoCorreo({
        DATABASE_URL: url,
        KUMA_PUSH_CORREOS: 'https://monitor.example.test/api/push/Correo_1234?status=up',
      }),
    ).toMatchObject({ KUMA_PUSH_CORREOS: 'Correo_1234', KUMA_PUSH_CORREOS_MALA: false });
    expect(
      leerEntornoCorreo({ DATABASE_URL: url, KUMA_PUSH_CORREOS: 'ficha mala, secreta!' }),
    ).toMatchObject({ KUMA_PUSH_CORREOS: undefined, KUMA_PUSH_CORREOS_MALA: true });
  });

  it('KUMA_PUSH_IA (ADR-049): igual, sin mostrar la ficha', () => {
    const url = 'postgresql://u:p@localhost:5432/db';
    expect(leerEntornoCorreo({ DATABASE_URL: url })).toMatchObject({
      KUMA_PUSH_IA: undefined,
      KUMA_PUSH_IA_MALA: false,
    });
    expect(
      leerEntornoCorreo({
        DATABASE_URL: url,
        KUMA_PUSH_IA: 'https://m.example.test/api/push/Chat_9999',
      }),
    ).toMatchObject({ KUMA_PUSH_IA: 'Chat_9999', KUMA_PUSH_IA_MALA: false });
    expect(leerEntornoCorreo({ DATABASE_URL: url, KUMA_PUSH_IA: 'mala secreta!' })).toMatchObject({
      KUMA_PUSH_IA: undefined,
      KUMA_PUSH_IA_MALA: true,
    });
  });
});

describe('secretos en archivos (worker, docs/03 §8 P4)', () => {
  const carpeta = mkdtempSync(join(tmpdir(), 'entorno-worker-'));
  afterAll(() => rmSync(carpeta, { recursive: true, force: true }));
  const archivo = (nombre: string, contenido: string) => {
    const ruta = join(carpeta, nombre);
    writeFileSync(ruta, contenido);
    return ruta;
  };

  it('lee DATABASE_URL, SMTP_URL y OPENAI_API_KEY de sus archivos', () => {
    const url = archivo('url', 'postgresql://u:p@db:5432/x\n');
    expect(leerEntorno({ DATABASE_URL_FILE: url }).DATABASE_URL).toBe('postgresql://u:p@db:5432/x');
    expect(
      leerEntornoCorreo({
        DATABASE_URL_FILE: url,
        SMTP_URL_FILE: archivo('smtp', 'smtps://u:c@smtp.ejemplo.co:465\n'),
      }).SMTP_URL,
    ).toBe('smtps://u:c@smtp.ejemplo.co:465');
    expect(
      leerEntornoEmbeddings({
        DATABASE_URL_FILE: url,
        OPENAI_API_KEY_FILE: archivo('openai', 'sk-prueba\n'),
      }).OPENAI_API_KEY,
    ).toBe('sk-prueba');
  });

  it('falla si vienen el valor y el archivo', () => {
    expect(() =>
      leerEntorno({ DATABASE_URL: 'postgresql://u:p@db/x', DATABASE_URL_FILE: archivo('d', 'x') }),
    ).toThrow('DATABASE_URL y DATABASE_URL_FILE no pueden venir juntas.');
  });

  it('la clave de Brevo llega por archivo; una mal formada no detiene el worker (ADR-043)', () => {
    const base = { DATABASE_URL: 'postgresql://u:p@db:5432/x' };
    const buena = leerEntornoCorreo({
      ...base,
      BREVO_API_KEY_FILE: archivo('brevo', 'clave-de-prueba-brevo-123\n'),
    });
    expect(buena.BREVO_API_KEY).toBe('clave-de-prueba-brevo-123');
    expect(buena.BREVO_API_KEY_MALA).toBe(false);
    // La marca del despliegue pasa tal cual: el lector del cupo la trata como «sin clave».
    expect(
      leerEntornoCorreo({ ...base, BREVO_API_KEY_FILE: archivo('marca', 'ninguna') }).BREVO_API_KEY,
    ).toBe('ninguna');
    const mala = leerEntornoCorreo({ ...base, BREVO_API_KEY: 'con espacios en medio' });
    expect(mala.BREVO_API_KEY).toBeUndefined();
    expect(mala.BREVO_API_KEY_MALA).toBe(true);
    expect(leerEntornoCorreo({ ...base, BREVO_API_KEY: '' }).BREVO_API_KEY).toBeUndefined();
  });

  it('el contenedor del gasto real solo lee la BD, Sentry y la ruta de su llave (ADR-047)', () => {
    const base = { DATABASE_URL: 'postgresql://u:p@db:5432/x' };
    const costos = leerEntornoCostos({
      ...base,
      COSTOS_LLAVE_PRIVADA_FILE: '/run/secrets/costos_llave_privada',
      SMTP_URL: 'smtps://u:p@correo:465',
    });
    expect(costos.COSTOS_LLAVE_PRIVADA_FILE).toBe('/run/secrets/costos_llave_privada');
    expect(costos).not.toHaveProperty('SMTP_URL');
  });
});
