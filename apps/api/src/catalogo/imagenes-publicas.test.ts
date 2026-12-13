import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Module } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAppCon } from '../app.js';
import { ENTORNO } from '../configuracion.js';
import { ENTORNO_PRUEBA } from '../entorno.prueba.js';
import { CACHE_IMAGENES, ImagenesPublicasController } from './imagenes-publicas.controller.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const WEBP = Buffer.from('RIFF0000WEBPVP8 ', 'latin1');
const PROPIA = '0b1e8f9a-2c3d-4e5f-8a9b-0c1d2e3f4a5b.webp';

describe('fotos de los productos para la web', () => {
  let app: NestFastifyApplication;
  let raiz: string;
  let imagenes: string;
  // Windows sin permiso de enlaces no los crea: esas pruebas se omiten (en CI, Linux, corren).
  let enlaceCreado = false;
  let carpetaEnlazada = false;

  beforeAll(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'imagenes-'));
    imagenes = join(raiz, 'imagenes');
    await mkdir(join(imagenes, 'catalogo', 'imagenes', 'sillas-gerente'), { recursive: true });
    await mkdir(join(imagenes, 'productos'), { recursive: true });
    await writeFile(join(imagenes, 'catalogo', 'imagenes', 'sillas-gerente', 'kan-gr.png'), PNG);
    await writeFile(join(imagenes, 'productos', PROPIA), WEBP);
    // Fuera de la carpeta de imágenes: nunca debe salir.
    await writeFile(join(raiz, 'secreto.png'), 'no');
    await mkdir(join(raiz, 'afuera'));
    await writeFile(join(raiz, 'afuera', 'kan-gr.png'), 'no');
    enlaceCreado = await symlink(
      join(raiz, 'secreto.png'),
      join(imagenes, 'catalogo', 'imagenes', 'sillas-gerente', 'enlace.png'),
    ).then(
      () => true,
      () => false,
    );
    carpetaEnlazada = await symlink(
      join(raiz, 'afuera'),
      join(imagenes, 'catalogo', 'imagenes', 'enlazada'),
      'dir',
    ).then(
      () => true,
      () => false,
    );

    @Module({
      controllers: [ImagenesPublicasController],
      providers: [{ provide: ENTORNO, useValue: { ...ENTORNO_PRUEBA, IMAGENES_DIR: imagenes } }],
    })
    class Prueba {}
    app = await crearAppCon(Prueba, ENTORNO_PRUEBA, { write: () => undefined });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
    await rm(raiz, { recursive: true, force: true });
  });

  const pedir = (url: string) => app.inject({ method: 'GET', url });

  it('sirve una foto del catálogo con su tipo, nosniff y caché pública', async () => {
    const r = await pedir('/api/cliente/imagenes/catalogo/imagenes/sillas-gerente/kan-gr.png');
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('image/png');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['content-disposition']).toBe('inline');
    expect(r.headers['cache-control']).toBe(CACHE_IMAGENES);
    expect(r.headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(r.headers['content-length']).toBe(String(PNG.length));
    expect(r.rawPayload.equals(PNG)).toBe(true);
  });

  it('sirve una foto subida desde el panel', async () => {
    const r = await pedir(`/api/cliente/imagenes/productos/${PROPIA}`);
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('image/webp');
  });

  it.each([
    '/api/cliente/imagenes/catalogo/imagenes/sillas-gerente/no-existe.png',
    '/api/cliente/imagenes/catalogo/imagenes/..%2F..%2F/secreto.png',
    '/api/cliente/imagenes/catalogo/imagenes/sillas-gerente/..%2F..%2F..%2Fsecreto.png',
    '/api/cliente/imagenes/catalogo/imagenes/Sillas/kan-gr.png',
    '/api/cliente/imagenes/catalogo/imagenes/sillas-gerente/kan-gr.svg',
    '/api/cliente/imagenes/productos/no-es-uuid.webp',
    '/api/cliente/imagenes/productos/0b1e8f9a-2c3d-4e5f-8a9b-0c1d2e3f4a5b.png',
    '/api/cliente/imagenes/../secreto.png',
  ])('responde 404 sin leer fuera de la carpeta: %s', async (url) => {
    const r = await pedir(url);
    expect(r.statusCode).toBe(404);
    expect(r.headers['content-type']).toMatch(/^application\/json/);
    expect(r.headers['cache-control']).toBe('no-store');
  });

  // `ctx.skip()` y no `it.skipIf`: los enlaces se crean en beforeAll, después de reunir las pruebas.
  it('no sigue un archivo que es un enlace', async (ctx) => {
    if (!enlaceCreado) ctx.skip();
    const r = await pedir('/api/cliente/imagenes/catalogo/imagenes/sillas-gerente/enlace.png');
    expect(r.statusCode).toBe(404);
  });

  it('no sigue una carpeta que es un enlace hacia afuera', async (ctx) => {
    if (!carpetaEnlazada) ctx.skip();
    const r = await pedir('/api/cliente/imagenes/catalogo/imagenes/enlazada/kan-gr.png');
    expect(r.statusCode).toBe(404);
  });
});
