import { generateKeyPairSync, sign } from 'node:crypto';
import { type AddressInfo, connect } from 'node:net';
import { Body, Controller, Get, Module, Post, Req } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { FastifyRequest } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cerrarErroresRemotos,
  iniciarErroresRemotos,
  reportarError,
} from '@interoffice/shared/errores-remotos';
import { crearAppCon, RUTA_ACCESS_MONITOREO } from '../app.js';
import { ENTORNO_PRUEBA } from '../entorno.prueba.js';
import { CABECERA_ACCESS, VerificadorCloudflareAccess } from './access.js';

const EQUIPO = 'equipo-prueba.cloudflareaccess.com';
const AUD = 'c'.repeat(64);
const AUD_MONITOREO = 'd'.repeat(64);
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

function token(aud = AUD) {
  const b64 = (valor: unknown) => Buffer.from(JSON.stringify(valor)).toString('base64url');
  const ahora = Math.floor(Date.now() / 1000);
  const datos = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({
    iss: `https://${EQUIPO}`,
    aud: [aud],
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

describe('Cloudflare Access para Uptime Kuma (8.5)', () => {
  const claves = () =>
    Promise.resolve({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }] });

  it('valida el JWT de la aplicación de Kuma y nada más', async () => {
    const app = await crearAppCon(
      PruebaModule,
      ENTORNO_PRUEBA,
      { write: () => undefined },
      new VerificadorCloudflareAccess({ equipo: EQUIPO, auds: [AUD] }, { descargar: claves }),
      new VerificadorCloudflareAccess(
        { equipo: EQUIPO, auds: [AUD_MONITOREO] },
        { descargar: claves },
      ),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    try {
      const pedir = (cabeceras: Record<string, string> = {}) =>
        app.inject({ method: 'GET', url: RUTA_ACCESS_MONITOREO, headers: cabeceras });
      const bien = await pedir({ [CABECERA_ACCESS]: token(AUD_MONITOREO) });
      expect(bien.statusCode).toBe(204);
      expect(bien.body).toBe('');
      expect((await pedir()).statusCode).toBe(403);
      expect((await pedir({ [CABECERA_ACCESS]: 'x' })).statusCode).toBe(403);
      // Un token del panel no abre Kuma, ni uno de Kuma el panel.
      const delPanel = await pedir({ [CABECERA_ACCESS]: token(AUD) });
      expect(delPanel.statusCode).toBe(403);
      expect(delPanel.json()).toEqual({
        error: 'acceso_denegado',
        mensaje: 'Solicitud rechazada.',
      });
      const alPanel = await app.inject({
        method: 'GET',
        url: '/admin-api/prueba',
        headers: { [CABECERA_ACCESS]: token(AUD_MONITOREO) },
      });
      expect(alPanel.statusCode).toBe(403);
      expect((await app.inject({ method: 'POST', url: RUTA_ACCESS_MONITOREO })).statusCode).toBe(
        404,
      );
      // Caddy solo enruta /api/cliente/*, /api/health y /admin-api/* (ASVS 13.4.5). Con segmentos
      // `..`, crudos o codificados, la ruta interna no se alcanza desde ellas: la API no resuelve
      // los puntos. Va por un socket porque `inject` normaliza la URL antes de llegar a Fastify.
      await app.listen(0, '127.0.0.1');
      const { port } = app.getHttpServer().address() as AddressInfo;
      const crudo = (ruta: string) =>
        new Promise<string>((resolver, rechazar) => {
          const socket = connect(port, '127.0.0.1', () => {
            socket.write(
              `GET ${ruta} HTTP/1.1\r\nHost: localhost\r\n` +
                `${CABECERA_ACCESS}: ${token(AUD_MONITOREO)}\r\nConnection: close\r\n\r\n`,
            );
          });
          let texto = '';
          socket.on('data', (parte: Buffer) => (texto += parte.toString('latin1')));
          socket.on('end', () => resolver(texto.split('\r\n')[0] ?? ''));
          socket.on('error', rechazar);
        });
      expect(await crudo(RUTA_ACCESS_MONITOREO)).toBe('HTTP/1.1 204 No Content');
      for (const ruta of [
        '/api/cliente/../../interno/access/monitoreo',
        '/api/cliente/%2e%2e/%2e%2e/interno/access/monitoreo',
        '/admin-api/..%2finterno/access/monitoreo',
        '/api/cliente/%2F..%2F..%2Finterno%2Faccess%2Fmonitoreo',
      ]) {
        expect(await crudo(ruta), ruta).not.toMatch(/ 204 /);
      }
    } finally {
      await app.close();
    }
  });

  it('sin la AUD de Kuma la ruta no existe y Kuma queda cerrado', async () => {
    const app = await crearAppCon(
      PruebaModule,
      { ...ENTORNO_PRUEBA, ACCESS: { equipo: EQUIPO, auds: [AUD] } },
      { write: () => undefined },
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    try {
      const respuesta = await app.inject({
        method: 'GET',
        url: RUTA_ACCESS_MONITOREO,
        headers: { [CABECERA_ACCESS]: token(AUD_MONITOREO) },
      });
      expect(respuesta.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });
});

describe('Sentry al cerrar la API (8.5)', () => {
  it('cerrar la aplicación apaga el reporte y deja salir lo pendiente', async () => {
    const enviados: string[] = [];
    iniciarErroresRemotos({
      dsn: 'https://abc123def456@o1.ingest.sentry.io/42',
      servicio: 'api',
      entorno: 'test',
      enviar: (url) => {
        enviados.push(url);
        return Promise.resolve(200);
      },
    });
    const app = await crearAppCon(PruebaModule, ENTORNO_PRUEBA, { write: () => undefined });
    await app.init();
    reportarError(new Error('antes de cerrar'));
    await app.close();
    expect(enviados).toHaveLength(1);
    // Ya apagado: lo que llegue después no sale.
    reportarError(new TypeError('después de cerrar'));
    await cerrarErroresRemotos();
    expect(enviados).toHaveLength(1);
  });
});
