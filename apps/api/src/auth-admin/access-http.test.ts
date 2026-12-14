import { generateKeyPairSync, sign } from 'node:crypto';
import { Body, Controller, Get, Module, Post, Req } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { FastifyRequest } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAppCon } from '../app.js';
import { ENTORNO_PRUEBA } from '../entorno.prueba.js';
import { CABECERA_ACCESS, VerificadorCloudflareAccess } from './access.js';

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
    email: 'admin@ejemplo.co',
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

  @Get('identidad')
  identidad(@Req() peticion: FastifyRequest) {
    return { identidad: peticion.identidadAccess ?? null };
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
    const verificador = new VerificadorCloudflareAccess(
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
    '/%61dmin-api/no-existe',
    '//admin-api/prueba',
    '/ADMIN-API/prueba',
    '/admin-api;a/prueba',
    '/admin-api%2Fprueba',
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

  it('deja al controlador quién pasó por Access', async () => {
    const respuesta = await app.inject({
      method: 'GET',
      url: '/admin-api/prueba/identidad',
      headers: { [CABECERA_ACCESS]: token() },
    });
    expect(respuesta.json()).toEqual({ identidad: { correo: 'admin@ejemplo.co' } });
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

describe('Cloudflare Access en la API: arranque y fallas (8.2)', () => {
  it('con ACCESS en el entorno y sin verificador inyectado, exige el JWT', async () => {
    const app = await crearAppCon(
      PruebaModule,
      { ...ENTORNO_PRUEBA, ACCESS: { equipo: EQUIPO, auds: [AUD] } },
      { write: () => undefined },
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    try {
      // El rechazo llega antes de pedir las claves: no hay red en la prueba.
      expect((await app.inject({ method: 'GET', url: '/admin-api/prueba' })).statusCode).toBe(403);
      expect((await app.inject({ method: 'GET', url: '/api/prueba' })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('sin claves responde 503 servicio_no_disponible, sin errores en el log', async () => {
    const lineas: string[] = [];
    const verificador = new VerificadorCloudflareAccess(
      { equipo: EQUIPO, auds: [AUD] },
      { descargar: () => Promise.reject(new Error('caído')) },
    );
    const app = await crearAppCon(
      PruebaModule,
      ENTORNO_PRUEBA,
      { write: (linea: string) => lineas.push(linea) },
      verificador,
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    try {
      // El módulo de prueba no tiene la autenticación del admin y Nest lo avisa al arrancar.
      const antes = lineas.length;
      const respuesta = await app.inject({
        method: 'GET',
        url: '/admin-api/prueba',
        headers: { [CABECERA_ACCESS]: token() },
      });
      expect(respuesta.statusCode).toBe(503);
      expect(respuesta.json()).toMatchObject({
        error: 'servicio_no_disponible',
        mensaje: 'El servicio no está disponible. Intente de nuevo.',
      });
      const errores = lineas
        .slice(antes)
        .filter((linea) => (JSON.parse(linea) as { level: number }).level >= 50);
      expect(errores).toEqual([]);
    } finally {
      await app.close();
    }
  });
});
