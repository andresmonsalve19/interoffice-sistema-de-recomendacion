import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IMAGENES_DIR_DESARROLLO, IMPORTACIONES_DIR_DESARROLLO, leerEntorno } from './entorno.js';

/** Clave de prueba: 32 bytes en cero. */
const CLAVE = Buffer.alloc(32).toString('base64');
const BASE = { DATABASE_URL: 'postgres://u:p@localhost:5432/db', MASTER_KEY: CLAVE };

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
});
