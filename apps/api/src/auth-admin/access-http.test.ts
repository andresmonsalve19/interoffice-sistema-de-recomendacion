import { generateKeyPairSync, sign } from 'node:crypto';
import { Body, Controller, Get, Module, Post } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAppCon } from '../app.js';
import { ENTORNO_PRUEBA } from '../entorno.prueba.js';
import { CABECERA_ACCESS, VerificadorAccess } from './access.js';

const EQUIPO = 'equipo-prueba.cloudflareaccess.com';
const AUD = 'c'.repeat(64);
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

function token() {
  const b64 = (valor: unknown) => Buffer.from(JSON.stringify(valor)).toString('base64url');
  const ahora = Math.floor(Date.now() / 1000);
  const datos = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({
    iss: `https://${EQUIPO}`,
    aud: [AUD],
    exp: ahora + 600,
    iat: ahora,
  })}`;
  return `${datos}.${sign('sha256', Buffer.from(datos), privateKey).toString('base64url')}`;
}

@Controller('admin-api/prueba')
class AdminPruebaController {
  @Get()
  leer() {
    return { ok: true };
  }

  @Post()
  escribir(@Body() cuerpo: unknown) {
    return { cuerpo };
  }
}

@Controller('api/prueba')
class PublicaPruebaController {
  @Get()
  leer() {
    return { ok: true };
  }
}

@Module({ controllers: [AdminPruebaController, PublicaPruebaController] })
class PruebaModule {}

describe('Cloudflare Access en la API (8.2)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    const verificador = new VerificadorAccess(
      { equipo: EQUIPO, auds: [AUD] },
      {
        descargar: () =>
          Promise.resolve({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }] }),
      },
    );
    app = await crearAppCon(PruebaModule, ENTORNO_PRUEBA, { write: () => undefined }, verificador);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    '/admin-api/prueba',
    '/admin-api/prueba?x=1',
    '/admin-api/no-existe',
    '/admin-api',
    '/%61dmin-api/prueba',
  ])('GET %s sin el JWT de Access responde 403 con el formato y las cabeceras', async (url) => {
    const respuesta = await app.inject({ method: 'GET', url });
    expect(respuesta.statusCode).toBe(403);
    expect(respuesta.json()).toEqual({ error: 'acceso_denegado', mensaje: 'Solicitud rechazada.' });
    expect(respuesta.headers['cache-control']).toBe('no-store');
    expect(respuesta.headers['x-request-id']).toBeDefined();
  });

  it('con el JWT de Access deja pasar la solicitud', async () => {
    const respuesta = await app.inject({
      method: 'GET',
      url: '/admin-api/prueba',
      headers: { [CABECERA_ACCESS]: token() },
    });
    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toEqual({ ok: true });
  });

  it('rechaza un cambio sin el JWT antes de leer el cuerpo', async () => {
    const respuesta = await app.inject({
      method: 'POST',
      url: '/admin-api/prueba',
      payload: '{mal formado',
      headers: { 'content-type': 'application/json' },
    });
    expect(respuesta.statusCode).toBe(403);
  });

  it('no lo pide fuera de /admin-api', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/prueba' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/admin-apix' })).statusCode).toBe(404);
  });
});
