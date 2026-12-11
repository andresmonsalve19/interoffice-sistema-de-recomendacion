import { Body, Controller, Get, Module, Post, Query } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { crearAppCon } from '../app.js';
import { ErrorApi } from './error-api.js';
import { MAX_DETALLES, ValidacionZod } from './validacion.js';

const esquemaCliente = z.strictObject({
  documento: z.string().regex(/^\d{6,10}$/),
  correo: z.email(),
  cantidad: z.coerce.number().int().min(1),
});

@Controller('api/prueba')
class PruebaController {
  @Post('cliente')
  cliente(@Body(new ValidacionZod(esquemaCliente)) cuerpo: z.output<typeof esquemaCliente>) {
    return { cantidad: cuerpo.cantidad };
  }

  @Post('lista')
  lista(@Body(new ValidacionZod(z.array(z.number()))) cuerpo: number[]) {
    return { total: cuerpo.length };
  }

  @Get('propio')
  propio() {
    throw new ErrorApi(409, 'cotizacion_cerrada', 'La cotización ya se envió.');
  }

  @Get('interno')
  interno() {
    throw new Error('Conexión rechazada a postgres://usuario:clave@db');
  }

  @Get('interno-api')
  internoApi() {
    throw new ErrorApi(500, 'secreto', 'Detalle interno que no debe salir');
  }

  @Get('consulta')
  consulta(
    @Query(new ValidacionZod(z.object({ pagina: z.coerce.number().int().min(1) })))
    q: {
      pagina: number;
    },
  ) {
    return q;
  }
}

@Module({ controllers: [PruebaController] })
class PruebaModule {}

describe('base de la API', () => {
  let app: NestFastifyApplication;
  const lineas: string[] = [];
  const registros = () => lineas.map((l) => JSON.parse(l) as Record<string, unknown>);

  beforeAll(async () => {
    app = await crearAppCon(
      PruebaModule,
      { NODE_ENV: 'test', API_PUERTO: 4000, DATABASE_URL: 'postgres://u:p@127.0.0.1:1/x' },
      { write: (linea) => lineas.push(linea) },
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  const enviar = (url: string, payload: unknown) =>
    app.inject({ method: 'POST', url, payload: payload as object });

  it('entrega el dato ya validado y transformado por el esquema', async () => {
    const r = await enviar('/api/prueba/cliente', {
      documento: '12345678',
      correo: 'a@b.co',
      cantidad: '3',
    });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toEqual({ cantidad: 3 });
  });

  it('rechaza la entrada inválida con detalles en español y sin los valores recibidos', async () => {
    const r = await enviar('/api/prueba/cliente', {
      documento: 'NIT-SECRETO-99',
      correo: 'correo.secreto@',
      cantidad: 0,
      extra: 1,
    });
    expect(r.statusCode).toBe(400);
    const cuerpo = r.json<{ error: string; mensaje: string; detalles: { campo: string }[] }>();
    expect(cuerpo.error).toBe('entrada_invalida');
    expect(cuerpo.mensaje).toBe('Revise los datos enviados.');
    expect(cuerpo.detalles.map((d) => d.campo)).toEqual(['documento', 'correo', 'cantidad', '']);
    expect(r.body).not.toMatch(/SECRETO|secreto/);
    expect(r.body).toMatch(/Llave desconocida/);
  });

  it('valida también la consulta de la URL', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/prueba/consulta?pagina=0' });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toMatchObject({ error: 'entrada_invalida' });
  });

  it('limita la cantidad de detalles', async () => {
    const r = await enviar(
      '/api/prueba/lista',
      Array.from({ length: 500 }, () => 'x'),
    );
    expect(r.statusCode).toBe(400);
    expect(r.json<{ detalles: unknown[] }>().detalles).toHaveLength(MAX_DETALLES);
  });

  it('responde un ErrorApi con su código y su mensaje', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/prueba/propio' });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toEqual({
      error: 'cotizacion_cerrada',
      mensaje: 'La cotización ya se envió.',
    });
  });

  it.each(['/api/prueba/interno', '/api/prueba/interno-api'])(
    'en %s responde un 500 genérico con el id de la solicitud y nada interno',
    async (url) => {
      const r = await app.inject({ method: 'GET', url });
      expect(r.statusCode).toBe(500);
      expect(r.json()).toEqual({
        error: 'interno',
        mensaje: 'Ocurrió un error interno. Intente de nuevo más tarde.',
        solicitud: r.headers['x-request-id'],
      });
      expect(r.body).not.toMatch(/postgres|clave|secreto|Detalle/i);
    },
  );

  it('responde 404 en español en una ruta que no existe', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/no-existe' });
    expect(r.statusCode).toBe(404);
    expect(r.json()).toEqual({ error: 'no_encontrado', mensaje: 'No encontramos lo que busca.' });
  });

  it('responde 400 en español a un JSON mal formado', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/prueba/cliente',
      headers: { 'content-type': 'application/json' },
      payload: '{"documento": ',
    });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toEqual({
      error: 'solicitud_invalida',
      mensaje: 'No pudimos procesar la solicitud.',
    });
  });

  it('responde 413 a un cuerpo de más de 1 MB', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/prueba/lista',
      headers: { 'content-type': 'application/json' },
      payload: `[${'1,'.repeat(600_000)}1]`,
    });
    expect(r.statusCode).toBe(413);
    expect(r.json()).toMatchObject({ error: 'demasiado_grande' });
  });

  it('responde 415 a un tipo de contenido que no admite', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/prueba/cliente',
      headers: { 'content-type': 'application/x-otro' },
      payload: 'hola',
    });
    expect(r.statusCode).toBe(415);
    expect(r.json()).toMatchObject({ error: 'tipo_no_admitido' });
  });

  it('pone sus cabeceras en toda respuesta y no acepta un id de solicitud de afuera', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/no-existe',
      headers: { 'x-request-id': 'falso' },
    });
    expect(r.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['content-security-policy']).toBe("default-src 'none';frame-ancestors 'none'");
    expect(r.headers['x-frame-options']).toBe('DENY');
  });

  it('registra una línea JSON por solicitud, sin la consulta de la URL', async () => {
    lineas.length = 0;
    const r = await app.inject({
      method: 'GET',
      url: '/api/prueba/consulta?pagina=2&documento=900123456',
    });
    expect(r.statusCode).toBe(200);
    expect(registros()).toEqual([
      expect.objectContaining({
        level: 30,
        solicitud: r.headers['x-request-id'],
        metodo: 'GET',
        ruta: '/api/prueba/consulta',
        estado: 200,
        msg: 'Solicitud atendida',
      }),
    ]);
    expect(lineas.join('')).not.toContain('900123456');
  });

  it('registra el error interno completo solo en el log', async () => {
    lineas.length = 0;
    const r = await app.inject({ method: 'GET', url: '/api/prueba/interno' });
    const error = registros().find((l) => l['level'] === 50);
    expect(error).toMatchObject({
      solicitud: r.headers['x-request-id'],
      msg: 'Error al atender la solicitud',
      err: { message: 'Conexión rechazada a postgres://usuario:clave@db' },
    });
    expect((error?.['err'] as { stack?: string }).stack).toContain('interno');
  });

  it('oculta en el log los campos sensibles y las cabeceras de sesión', () => {
    lineas.length = 0;
    app
      .getHttpAdapter()
      .getInstance()
      .log.info({
        cuerpo: {
          contrasena: 'x1',
          clave: 'x2',
          codigo: '123456',
          documento: '9001',
          correo: 'a@b',
        },
        req: { headers: { authorization: 'Bearer x3', cookie: 'sesion=x4' } },
      });
    expect(lineas.join('')).not.toMatch(/x1|x2|123456|9001|a@b|x3|x4/);
  });
});
