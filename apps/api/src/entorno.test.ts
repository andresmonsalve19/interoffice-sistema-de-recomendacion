import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  IMAGENES_DIR_DESARROLLO,
  IMPORTACIONES_DIR_DESARROLLO,
  leerEntorno,
  TURNSTILE_SECRETO_PRUEBA,
  variablesConSecretos,
} from './entorno.js';

/** Clave de prueba: 32 bytes en cero. */
const CLAVE = Buffer.alloc(32).toString('base64');
const BASE = { DATABASE_URL: 'postgres://u:p@localhost:5432/db', MASTER_KEY: CLAVE };
/** Lo que la identificación del cliente exige en producción (3.6). */
const CLIENTE = {
  WEB_ORIGEN: 'https://www.ejemplo.co',
  TURNSTILE_SECRET: '0x4AAAAAAAsecretoReal',
  SMTP_URL: 'smtps://usuario:clave@smtp.ejemplo.co:465',
  CORREO_REMITENTE: 'Interoffice <no-responder@ejemplo.co>',
  // La IP fija de Caddy en la red del borde (infra/docker-compose.yml).
  PROXY_CONFIABLE: '172.30.10.10',
  // Cloudflare Access delante del panel (8.2): valores de ejemplo, no los de un equipo real.
  ACCESS_EQUIPO: 'equipo-prueba.cloudflareaccess.com',
  ACCESS_AUD: 'a'.repeat(64),
};

describe('leerEntorno', () => {
  it('aplica valores por defecto y decodifica la clave maestra', () => {
    const entorno = leerEntorno(BASE);
    expect(entorno).toMatchObject({ NODE_ENV: 'development', API_PUERTO: 4000 });
    expect(entorno.MASTER_KEY).toEqual(Buffer.alloc(32));
    expect(entorno.MASTER_KEY_VERSION).toBe(1);
    expect(entorno.ADMIN_ORIGEN).toBe('http://localhost:3002');
    expect(entorno.IMAGENES_DIR).toBe(resolve(IMAGENES_DIR_DESARROLLO));
    expect(entorno.IMPORTACIONES_DIR).toBe(resolve(IMPORTACIONES_DIR_DESARROLLO));
  });

  it('el evaluador asíncrono queda apagado salvo con EVALUADOR_ACTIVO=si', () => {
    expect(leerEntorno(BASE).EVALUADOR_ACTIVO).toBeNull();
    // El compose la pasa vacía (`${EVALUADOR_ACTIVO:-}`): sin fijar, el panel la puede encender.
    expect(leerEntorno({ ...BASE, EVALUADOR_ACTIVO: '' }).EVALUADOR_ACTIVO).toBeNull();
    expect(leerEntorno({ ...BASE, EVALUADOR_ACTIVO: 'no' }).EVALUADOR_ACTIVO).toBe('no');
    expect(leerEntorno({ ...BASE, EVALUADOR_ACTIVO: 'si' }).EVALUADOR_ACTIVO).toBe('si');
    expect(() => leerEntorno({ ...BASE, EVALUADOR_ACTIVO: 'true' })).toThrow(/EVALUADOR_ACTIVO/);
  });

  it('el monitor «Chat con la IA» (ADR-049) corre solo con MONITOR_IA=si', () => {
    expect(leerEntorno(BASE).MONITOR_IA).toBeUndefined();
    // El compose pone `${KUMA_PUSH_IA:+si}`: vacía sin ficha.
    expect(leerEntorno({ ...BASE, MONITOR_IA: '' }).MONITOR_IA).toBeUndefined();
    expect(leerEntorno({ ...BASE, MONITOR_IA: 'si' }).MONITOR_IA).toBe('si');
    expect(() => leerEntorno({ ...BASE, MONITOR_IA: 'https://x/api/push/f' })).toThrow(
      /MONITOR_IA/,
    );
  });

  it('lee los dominios de los correos de la empresa', () => {
    expect(leerEntorno(BASE).DOMINIOS_CORREO_EMPRESA).toBeNull();
    expect(
      leerEntorno({ ...BASE, DOMINIOS_CORREO_EMPRESA: ' Interoffice.com.co, @otro.co ' })
        .DOMINIOS_CORREO_EMPRESA,
    ).toEqual(['interoffice.com.co', 'otro.co']);
    expect(() => leerEntorno({ ...BASE, DOMINIOS_CORREO_EMPRESA: 'no es dominio' })).toThrow(
      /DOMINIOS_CORREO_EMPRESA/,
    );
  });

  it('falla si falta DATABASE_URL, sin imprimir valores', () => {
    expect(() => leerEntorno({ API_PUERTO: '4000', MASTER_KEY: CLAVE })).toThrow(/DATABASE_URL/);
  });

  it('rechaza una URL que no es de PostgreSQL', () => {
    expect(() => leerEntorno({ ...BASE, DATABASE_URL: 'mysql://secreto@host/db' })).toThrow(
      /^Variables de entorno inválidas o faltantes: DATABASE_URL$/,
    );
  });

  it.each([
    ['falta', undefined],
    ['corta', Buffer.alloc(16).toString('base64')],
    ['larga', Buffer.alloc(48).toString('base64')],
    ['no es base64', 'x'.repeat(43) + '!'],
  ])('rechaza la clave maestra si %s, sin imprimirla', (_caso, valor) => {
    expect(() => leerEntorno({ ...BASE, MASTER_KEY: valor })).toThrow(
      /^Variables de entorno inválidas o faltantes: MASTER_KEY$/,
    );
  });

  it('en producción rechaza una clave maestra débil (la de ceros de las pruebas)', () => {
    const origen = {
      ADMIN_ORIGEN: 'https://admin.ejemplo.co',
      IMAGENES_DIR: '/data/imagenes',
      IMPORTACIONES_DIR: '/data/importaciones',
      ...CLIENTE,
    };
    expect(() => leerEntorno({ ...BASE, ...origen, NODE_ENV: 'production' })).toThrow(
      /^Variables de entorno inválidas o faltantes: MASTER_KEY$/,
    );
    const fuerte = Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('base64');
    expect(
      leerEntorno({
        ...BASE,
        NODE_ENV: 'production',
        MASTER_KEY: fuerte,
        ...origen,
      }).NODE_ENV,
    ).toBe('production');
  });

  it('en producción exige el origen del panel', () => {
    const fuerte = Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('base64');
    expect(() =>
      leerEntorno({
        ...BASE,
        NODE_ENV: 'production',
        MASTER_KEY: fuerte,
        ...CLIENTE,
        IMAGENES_DIR: '/data/imagenes',
        IMPORTACIONES_DIR: '/data/importaciones',
      }),
    ).toThrow(/^Variables de entorno inválidas o faltantes: ADMIN_ORIGEN$/);
  });

  it('en producción exige la carpeta de las imágenes, como ruta absoluta', () => {
    const fuerte = Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('base64');
    const produccion = {
      ...BASE,
      NODE_ENV: 'production',
      MASTER_KEY: fuerte,
      ...CLIENTE,
      ADMIN_ORIGEN: 'https://admin.ejemplo.co',
      IMPORTACIONES_DIR: '/data/importaciones',
    };
    expect(() => leerEntorno(produccion)).toThrow(
      /^Variables de entorno inválidas o faltantes: IMAGENES_DIR$/,
    );
    expect(() => leerEntorno({ ...produccion, IMAGENES_DIR: 'relativa/imagenes' })).toThrow(
      /^Variables de entorno inválidas o faltantes: IMAGENES_DIR$/,
    );
    expect(
      leerEntorno({ ...produccion, IMAGENES_DIR: '/data/uploads/imagenes' }).IMAGENES_DIR,
    ).toBe('/data/uploads/imagenes');
  });

  it('en producción exige la carpeta de las importaciones, como ruta absoluta', () => {
    const fuerte = Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('base64');
    const produccion = {
      ...BASE,
      NODE_ENV: 'production',
      MASTER_KEY: fuerte,
      ...CLIENTE,
      ADMIN_ORIGEN: 'https://admin.ejemplo.co',
      IMAGENES_DIR: '/data/imagenes',
    };
    expect(() => leerEntorno(produccion)).toThrow(
      /^Variables de entorno inválidas o faltantes: IMPORTACIONES_DIR$/,
    );
    expect(() => leerEntorno({ ...produccion, IMPORTACIONES_DIR: 'relativa' })).toThrow(
      /^Variables de entorno inválidas o faltantes: IMPORTACIONES_DIR$/,
    );
  });

  it('fuera de producción usa la web, Mailpit y la clave de prueba de Turnstile', () => {
    const entorno = leerEntorno(BASE);
    expect(entorno).toMatchObject({
      WEB_ORIGEN: 'http://localhost:3000',
      TURNSTILE_SECRET: TURNSTILE_SECRETO_PRUEBA,
      SMTP_URL: 'smtp://localhost:1025',
      SMTP_EXIGE_TLS: false,
    });
  });

  describe('en producción, la identificación del cliente (3.6)', () => {
    const fuerte = Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('base64');
    const produccion = {
      ...BASE,
      ...CLIENTE,
      NODE_ENV: 'production',
      MASTER_KEY: fuerte,
      ADMIN_ORIGEN: 'https://admin.ejemplo.co',
      IMAGENES_DIR: '/data/imagenes',
      IMPORTACIONES_DIR: '/data/importaciones',
    };

    it.each(['WEB_ORIGEN', 'TURNSTILE_SECRET', 'SMTP_URL', 'CORREO_REMITENTE'] as const)(
      'exige %s',
      (variable) => {
        expect(() => leerEntorno({ ...produccion, [variable]: undefined })).toThrow(
          new RegExp(`^Variables de entorno inválidas o faltantes: ${variable}$`),
        );
      },
    );

    it('exige STARTTLS con un servidor de correo real, aunque la web sea local', () => {
      expect(leerEntorno(produccion).SMTP_EXIGE_TLS).toBe(true);
      const local = { ...produccion, WEB_ORIGEN: 'http://localhost:3000' };
      expect(
        leerEntorno({ ...local, SMTP_URL: 'smtp://smtp-relay.brevo.com:587' }).SMTP_EXIGE_TLS,
      ).toBe(true);
    });

    it.each([
      TURNSTILE_SECRETO_PRUEBA,
      '2x0000000000000000000000000000000AA',
      '3x0000000000000000000000000000000AA',
    ])('rechaza la clave de prueba de Turnstile %s con una web real', (secreto) => {
      expect(() => leerEntorno({ ...produccion, TURNSTILE_SECRET: secreto })).toThrow(
        /^Variables de entorno inválidas o faltantes: TURNSTILE_SECRET$/,
      );
    });

    it('acepta la clave de prueba y correo sin TLS si la web y el panel son locales', () => {
      const entorno = leerEntorno({
        ...produccion,
        WEB_ORIGEN: 'http://localhost:3000',
        ADMIN_ORIGEN: 'http://localhost:3002',
        TURNSTILE_SECRET: TURNSTILE_SECRETO_PRUEBA,
        SMTP_URL: 'smtp://mailpit:1025',
        SMTP_SIN_TLS_LOCAL: 'si',
      });
      expect(entorno.SMTP_EXIGE_TLS).toBe(false);
    });

    it('en producción, un host «mailpit» sin SMTP_SIN_TLS_LOCAL=si sigue exigiendo TLS', () => {
      expect(leerEntorno({ ...produccion, SMTP_URL: 'smtp://mailpit:1025' }).SMTP_EXIGE_TLS).toBe(
        true,
      );
      expect(() => leerEntorno({ ...produccion, SMTP_SIN_TLS_LOCAL: 'true' })).toThrow(
        /SMTP_SIN_TLS_LOCAL/,
      );
    });

    it('rechaza la clave de prueba de Turnstile si el panel es real, aunque la web sea local', () => {
      expect(() =>
        leerEntorno({
          ...produccion,
          WEB_ORIGEN: 'http://localhost:3000',
          TURNSTILE_SECRET: TURNSTILE_SECRETO_PRUEBA,
        }),
      ).toThrow(/^Variables de entorno inválidas o faltantes: TURNSTILE_SECRET$/);
    });

    it('exige Cloudflare Access para el panel (8.2), salvo con la web y el panel en localhost', () => {
      const sinAccess = { ...produccion, ACCESS_EQUIPO: undefined, ACCESS_AUD: undefined };
      expect(() => leerEntorno(sinAccess)).toThrow(
        /^Variables de entorno inválidas o faltantes: ACCESS_EQUIPO$/,
      );
      // Solo el panel local no basta: una web pública con el panel mal configurado.
      expect(() => leerEntorno({ ...sinAccess, ADMIN_ORIGEN: 'http://localhost:3002' })).toThrow(
        /^Variables de entorno inválidas o faltantes: ACCESS_EQUIPO$/,
      );
      expect(
        leerEntorno({
          ...sinAccess,
          ADMIN_ORIGEN: 'http://localhost:3002',
          WEB_ORIGEN: 'http://localhost:3000',
        }).ACCESS,
      ).toBe(undefined);
      expect(leerEntorno(produccion).ACCESS).toEqual({
        equipo: 'equipo-prueba.cloudflareaccess.com',
        auds: ['a'.repeat(64)],
      });
    });

    it('ACCESS_EQUIPO y ACCESS_AUD van juntas', () => {
      expect(() => leerEntorno({ ...produccion, ACCESS_AUD: undefined })).toThrow(
        /^Variables de entorno inválidas o faltantes: ACCESS_AUD$/,
      );
      expect(() => leerEntorno({ ...BASE, ACCESS_EQUIPO: CLIENTE.ACCESS_EQUIPO })).toThrow(
        /^Variables de entorno inválidas o faltantes: ACCESS_AUD$/,
      );
    });

    it('la AUD de Kuma (8.5) es opcional, necesita el equipo y no puede ser la del panel', () => {
      expect(leerEntorno(produccion).ACCESS_MONITOREO).toBe(undefined);
      expect(
        leerEntorno({ ...produccion, ACCESS_AUD_MONITOREO: 'd'.repeat(64) }).ACCESS_MONITOREO,
      ).toEqual({ equipo: 'equipo-prueba.cloudflareaccess.com', auds: ['d'.repeat(64)] });
      expect(() =>
        leerEntorno({ ...produccion, ACCESS_AUD_MONITOREO: `${'d'.repeat(64)},${'a'.repeat(64)}` }),
      ).toThrow(/^Variables de entorno inválidas o faltantes: ACCESS_AUD_MONITOREO$/);
      expect(() => leerEntorno({ ...BASE, ACCESS_AUD_MONITOREO: 'd'.repeat(64) })).toThrow(
        /^Variables de entorno inválidas o faltantes: ACCESS_AUD_MONITOREO$/,
      );
      expect(() => leerEntorno({ ...produccion, ACCESS_AUD_MONITOREO: 'no-es-hex' })).toThrow(
        /^Variables de entorno inválidas o faltantes: ACCESS_AUD_MONITOREO(\.\d)?$/,
      );
    });

    it('SENTRY_DSN y VERSION_APP (8.5): vacías cuentan como ausentes y se validan', () => {
      const dsn = 'https://abc123def456@o1.ingest.sentry.io/42';
      const vacias = leerEntorno({ ...produccion, SENTRY_DSN: '', VERSION_APP: '' });
      expect(vacias.SENTRY_DSN).toBe(undefined);
      expect(vacias.VERSION_APP).toBe(undefined);
      const llenas = leerEntorno({ ...produccion, SENTRY_DSN: dsn, VERSION_APP: 'a'.repeat(40) });
      expect(llenas.SENTRY_DSN).toBe(dsn);
      expect(llenas.VERSION_APP).toBe('a'.repeat(40));
      for (const [variable, valor] of [
        ['SENTRY_DSN', 'http://abc@o1.ingest.sentry.io/42'],
        ['SENTRY_DSN', 'no es un dsn'],
        ['VERSION_APP', 'v 1'],
      ] as const) {
        expect(() => leerEntorno({ ...produccion, [variable]: valor })).toThrow(
          new RegExp(`^Variables de entorno inválidas o faltantes: ${variable}$`),
        );
      }
    });

    it('acepta varias AUD separadas por comas', () => {
      const auds = `${'a'.repeat(64)}, ${'b'.repeat(64)}`;
      expect(leerEntorno({ ...produccion, ACCESS_AUD: auds }).ACCESS?.auds).toEqual([
        'a'.repeat(64),
        'b'.repeat(64),
      ]);
    });

    it.each([
      ['ACCESS_EQUIPO', 'equipo.ejemplo.co'],
      ['ACCESS_EQUIPO', 'https://equipo.cloudflareaccess.com'],
      ['ACCESS_EQUIPO', 'equipo.cloudflareaccess.com/'],
      ['ACCESS_EQUIPO', 'a.b.cloudflareaccess.com'],
      ['ACCESS_AUD', ''],
      ['ACCESS_AUD', 'no-es-hex'],
      ['ACCESS_AUD', `${'a'.repeat(64)},`],
      ['ACCESS_AUD', Array.from({ length: 5 }, () => 'a'.repeat(64)).join(',')],
    ])('rechaza %s=%s', (variable, valor) => {
      // Una AUD mala sale con su posición (ACCESS_AUD.1); nunca con el valor.
      expect(() => leerEntorno({ ...produccion, [variable]: valor })).toThrow(
        new RegExp(`^Variables de entorno inválidas o faltantes: ${variable}(\\.\\d)?$`),
      );
    });

    it('rechaza un remitente con saltos de línea y un correo que no es SMTP', () => {
      expect(() =>
        leerEntorno({ ...produccion, CORREO_REMITENTE: 'a@b.co\r\nBcc: x@y.co' }),
      ).toThrow(/CORREO_REMITENTE/);
      expect(() => leerEntorno({ ...produccion, SMTP_URL: 'http://smtp.ejemplo.co' })).toThrow(
        /SMTP_URL/,
      );
    });
  });

  it.each([
    'https://admin.ejemplo.co/',
    'https://admin.ejemplo.co/panel',
    'http://admin.ejemplo.co',
    'admin.ejemplo.co',
    'https://admin.ejemplo.co?x=1',
  ])('rechaza %s como origen del panel', (valor) => {
    expect(() => leerEntorno({ ...BASE, ADMIN_ORIGEN: valor })).toThrow(
      /^Variables de entorno inválidas o faltantes: ADMIN_ORIGEN$/,
    );
  });

  it.each(['https://admin.ejemplo.co', 'https://admin.ejemplo.co:8443', 'http://localhost:3002'])(
    'acepta %s como origen del panel',
    (valor) => {
      expect(leerEntorno({ ...BASE, ADMIN_ORIGEN: valor }).ADMIN_ORIGEN).toBe(valor);
    },
  );

  it('rechaza las carpetas de imágenes e importaciones una dentro de la otra', () => {
    for (const [IMAGENES_DIR, IMPORTACIONES_DIR] of [
      ['/data/imagenes', '/data/imagenes/importaciones'],
      ['/data/todo/imagenes', '/data/todo'],
      ['/data/mismo', '/data/mismo/'],
    ]) {
      expect(() => leerEntorno({ ...BASE, IMAGENES_DIR, IMPORTACIONES_DIR })).toThrow(
        /^Variables de entorno inválidas o faltantes: IMPORTACIONES_DIR$/,
      );
    }
    expect(() =>
      leerEntorno({
        ...BASE,
        IMAGENES_DIR: '/data/imagenes',
        IMPORTACIONES_DIR: '/data/imagenes-viejas',
      }),
    ).not.toThrow();
  });

  it('fuera de producción confía en la máquina local y las redes privadas', () => {
    expect(leerEntorno(BASE).PROXY_CONFIABLE).toEqual(['loopback', 'uniquelocal']);
  });

  it('en producción exige el proxy de confianza', () => {
    const fuerte = Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('base64');
    const sinProxy = { ...CLIENTE, PROXY_CONFIABLE: undefined };
    const produccion = {
      ...BASE,
      NODE_ENV: 'production',
      MASTER_KEY: fuerte,
      ...sinProxy,
      ADMIN_ORIGEN: 'https://admin.ejemplo.co',
      IMAGENES_DIR: '/data/imagenes',
      IMPORTACIONES_DIR: '/data/importaciones',
    };
    expect(() => leerEntorno(produccion)).toThrow(
      /^Variables de entorno inválidas o faltantes: PROXY_CONFIABLE$/,
    );
    expect(leerEntorno({ ...produccion, PROXY_CONFIABLE: '172.30.10.10' }).PROXY_CONFIABLE).toEqual(
      ['172.30.10.10'],
    );
    expect(
      leerEntorno({ ...produccion, PROXY_CONFIABLE: '172.30.10.0/24,fd00:1::/64' }).PROXY_CONFIABLE,
    ).toEqual(['172.30.10.0/24', 'fd00:1::/64']);
    for (const amplio of ['uniquelocal', 'loopback', '10.0.0.0/8', '0.0.0.0/0', 'fd00::/8']) {
      expect(() =>
        leerEntorno({ ...produccion, PROXY_CONFIABLE: `172.30.10.10,${amplio}` }),
      ).toThrow(/^Variables de entorno inválidas o faltantes: PROXY_CONFIABLE$/);
    }
  });

  it('acepta IP, rangos y grupos con nombre separados por comas', () => {
    expect(
      leerEntorno({ ...BASE, PROXY_CONFIABLE: ' 172.30.10.10, 10.0.0.0/8,fd00::/8 ,loopback,' })
        .PROXY_CONFIABLE,
    ).toEqual(['172.30.10.10', '10.0.0.0/8', 'fd00::/8', 'loopback']);
  });

  it.each(['', ',', 'caddy', '172.30.10.10/33', '::1/129', '10.0.0.0/8/1', '10.0.0.0/x', '*'])(
    'rechaza %j como proxy de confianza',
    (valor) => {
      expect(() => leerEntorno({ ...BASE, PROXY_CONFIABLE: valor })).toThrow(
        /^Variables de entorno inválidas o faltantes: PROXY_CONFIABLE/,
      );
    },
  );

  describe('secretos en archivos (docs/03 §8 P4)', () => {
    const carpeta = mkdtempSync(join(tmpdir(), 'entorno-api-'));
    afterAll(() => rmSync(carpeta, { recursive: true, force: true }));
    const archivo = (nombre: string, contenido: string) => {
      const ruta = join(carpeta, nombre);
      writeFileSync(ruta, contenido);
      return ruta;
    };

    it('lee DATABASE_URL, MASTER_KEY, TURNSTILE_SECRET y SMTP_URL de sus archivos', () => {
      const entorno = leerEntorno({
        DATABASE_URL_FILE: archivo('url', `${BASE.DATABASE_URL}\n`),
        MASTER_KEY_FILE: archivo('clave', `${CLAVE}\n`),
        TURNSTILE_SECRET_FILE: archivo('turnstile', '0x4AAAAAAAsecretoReal'),
        SMTP_URL_FILE: archivo('smtp', 'smtps://u:c@smtp.ejemplo.co:465\n'),
      });
      expect(entorno.DATABASE_URL).toBe(BASE.DATABASE_URL);
      expect(entorno.MASTER_KEY).toEqual(Buffer.alloc(32));
      expect(entorno.TURNSTILE_SECRET).toBe('0x4AAAAAAAsecretoReal');
      expect(entorno.SMTP_URL).toBe('smtps://u:c@smtp.ejemplo.co:465');
    });

    it('falla si un archivo no existe o si vienen el valor y el archivo', () => {
      expect(() =>
        leerEntorno({ ...BASE, MASTER_KEY: undefined, MASTER_KEY_FILE: join(carpeta, 'no') }),
      ).toThrow('No se pudo leer el archivo de MASTER_KEY_FILE.');
      expect(() => leerEntorno({ ...BASE, MASTER_KEY_FILE: archivo('doble', CLAVE) })).toThrow(
        'MASTER_KEY y MASTER_KEY_FILE no pueden venir juntas.',
      );
    });

    it('las consolas reciben las variables con los secretos ya leídos', () => {
      const variables = variablesConSecretos({
        DATABASE_URL_FILE: archivo('url2', 'postgres://x'),
      });
      expect(variables).toEqual({ DATABASE_URL: 'postgres://x' });
    });
  });
});
