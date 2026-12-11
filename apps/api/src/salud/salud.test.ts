import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearApp } from '../app.js';

describe('GET /api/health', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    // Base inalcanzable a propósito: la prueba no depende de Docker.
    app = await crearApp({
      NODE_ENV: 'test',
      API_PUERTO: 4000,
      DATABASE_URL: 'postgres://u:p@127.0.0.1:1/x',
    });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('responde 503 y estado degradado si la base de datos no está disponible', async () => {
    const respuesta = await app.inject({ method: 'GET', url: '/api/health' });
    expect(respuesta.statusCode).toBe(503);
    expect(respuesta.json()).toEqual({ estado: 'degradado', baseDeDatos: 'error' });
  });

  it.each(['/health', '/no-existe'])('responde 404 en %s (solo existe bajo /api)', async (url) => {
    const respuesta = await app.inject({ method: 'GET', url });
    expect(respuesta.statusCode).toBe(404);
  });
});
