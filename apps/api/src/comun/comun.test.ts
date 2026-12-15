import { Body, Controller, Get, Module, Param, Post, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { crearAppCon } from '../app.js';
import { ENTORNO_PRUEBA } from '../entorno.prueba.js';
import { ErrorApi, ErrorNoDisponible } from './error-api.js';
import { RegistroNest } from './registro.js';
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

  @Get('no-disponible')
  noDisponible() {
    throw new ErrorNoDisponible('asesor_no_disponible', 'El asesor no está disponible.');
  }

  @Get('ocupado')
  ocupado() {
    throw new ErrorApi(503, 'servicio_ocupado', 'Detalle que no debe salir');
  }

  @Post('registro')
  registro(@Body(new ValidacionZod(z.record(z.string(), z.number()))) cuerpo: object) {
    return cuerpo;
  }

  @Get('p/:id')
  parametro(@Param('id') id: string) {
    return { largo: id.length };
  }

  @Get('proveedor')
  proveedor() {
    // Como el APICallError del AI SDK: trae statusCode y la conversación del cliente.
    throw Object.assign(new Error('Incorrect API key'), {
      statusCode: 401,
      requestBodyValues: { messages: [{ content: 'mi NIT es 900123456' }] },
    });
  }

  @Get('base')
  base() {
    // Como una violación de unicidad de PostgreSQL envuelta en un error propio.
    const causa = Object.assign(new Error('duplicate key value'), {
      code: '23505',
      detail: 'Key (documento)=(900123456) already exists.',
    });
    throw new Error('No se pudo guardar el cliente', { cause: causa });
  }

  @Get('ya-respondio')
  yaRespondio(@Res() respuesta: FastifyReply) {
    void respuesta.send({ listo: true });
    throw new Error('falla después de responder');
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
    app = await crearAppCon(PruebaModule, ENTORNO_PRUEBA, { write: (linea) => lineas.push(linea) });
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
    expect(r.body).not.toMatch(/SECRETO|secreto|extra/);
    expect(cuerpo.detalles.at(-1)).toEqual({
      campo: '',
      mensaje: 'Hay campos que no se esperaban.',
    });
  });

  it('no devuelve las claves recibidas que no parecen nombres de campo', async () => {
    const r = await enviar('/api/prueba/registro', { '900123456': 'x', 'juan@correo.co': 'y' });
    expect(r.statusCode).toBe(400);
    expect(r.json<{ detalles: unknown[] }>().detalles).toEqual([
      { campo: '900123456', mensaje: expect.any(String) as unknown },
      { campo: '*', mensaje: expect.any(String) as unknown },
    ]);
    expect(r.body).not.toContain('juan');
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

  it('un 503 propio lleva su código y su mensaje, sin el id de la solicitud', async () => {
    lineas.length = 0;
    const r = await app.inject({ method: 'GET', url: '/api/prueba/no-disponible' });
    // Es un estado que la persona debe conocer (el tope de gasto), no una falla: no va como error.
    expect(registros().filter((l) => (l['level'] as number) >= 50)).toEqual([]);
    expect(r.statusCode).toBe(503);
    expect(r.json()).toEqual({
      error: 'asesor_no_disponible',
      mensaje: 'El asesor no está disponible.',
    });
    // Cualquier otro 503 sigue genérico.
    const otro = await app.inject({ method: 'GET', url: '/api/prueba/ocupado' });
    expect(otro.statusCode).toBe(503);
    expect(otro.json()).toMatchObject({ error: 'no_disponible' });
    expect(otro.body).not.toMatch(/Detalle/);
    expect(registros().filter((l) => (l['level'] as number) >= 50)).toHaveLength(1);
  });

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

  it.each(['application/x-otro', 'application/x-www-form-urlencoded', 'text/plain'])(
    'responde 415 a %s: solo acepta JSON',
    async (tipo) => {
      const r = await app.inject({
        method: 'POST',
        url: '/api/prueba/cliente',
        headers: { 'content-type': tipo },
        payload: 'documento=12345678&correo=a%40b.co&cantidad=1',
      });
      expect(r.statusCode).toBe(415);
      expect(r.json()).toMatchObject({ error: 'tipo_no_admitido' });
    },
  );

  it.each([
    ['/api/%', 400, 'solicitud_invalida'],
    ['/api/prueba/p/%E0%A4%A', 400, 'solicitud_invalida'],
    [`/api/prueba/p/${'9'.repeat(150)}`, 414, 'demasiado_grande'],
  ])('responde %s con el formato propio y sus cabeceras', async (url, estado, error) => {
    lineas.length = 0;
    const r = await app.inject({ method: 'GET', url });
    expect(registros().map((l) => [l['ruta'], l['estado']])).toEqual([['(sin ruta)', estado]]);
    expect(r.statusCode).toBe(estado);
    expect(r.json()).toEqual({ error, mensaje: expect.any(String) as unknown });
    expect(r.body).not.toMatch(/E0|999|url/);
    expect(r.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['content-security-policy']).toBe("default-src 'none';frame-ancestors 'none'");
  });

  it('trata como interno el statusCode de un error que no es HTTP ni de Fastify', async () => {
    lineas.length = 0;
    const r = await app.inject({ method: 'GET', url: '/api/prueba/proveedor' });
    expect(r.statusCode).toBe(500);
    expect(r.json()).toMatchObject({ error: 'interno' });
    const error = registros().find((l) => l['level'] === 50);
    expect(error).toMatchObject({ err: { type: 'Error', message: 'Incorrect API key' } });
    expect(lineas.join('')).not.toContain('900123456');
  });

  it('registra la causa del error sin las propiedades que traen datos', async () => {
    lineas.length = 0;
    await app.inject({ method: 'GET', url: '/api/prueba/base' });
    const error = registros().find((l) => l['level'] === 50);
    expect(error).toMatchObject({
      err: {
        message: 'No se pudo guardar el cliente',
        cause: { message: 'duplicate key value', code: '23505' },
      },
    });
    expect(lineas.join('')).not.toContain('900123456');
  });

  it('no responde dos veces si el controlador ya respondió', async () => {
    lineas.length = 0;
    const r = await app.inject({ method: 'GET', url: '/api/prueba/ya-respondio' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ listo: true });
    expect(registros().filter((l) => (l['level'] as number) >= 40)).toEqual([
      expect.objectContaining({
        level: 50,
        err: expect.objectContaining({ message: 'falla después de responder' }) as unknown,
      }),
    ]);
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

  it('registra el patrón de la ruta, no el dato que va en ella', async () => {
    lineas.length = 0;
    await app.inject({ method: 'GET', url: '/api/prueba/p/900123456' });
    await app.inject({ method: 'GET', url: '/api/escaner/900123456' });
    expect(registros().map((l) => [l['ruta'], l['estado']])).toEqual([
      ['/api/prueba/p/:id', 200],
      ['(sin ruta)', 404],
    ]);
    expect(lineas.join('')).not.toContain('900123456');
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

  it('oculta en el log los campos sensibles en la raíz y hasta dos niveles', () => {
    lineas.length = 0;
    const log = app.getHttpAdapter().getInstance().log;
    log.info({ documento: 'v01', correo: 'v02', otp: 'v03' });
    log.info({
      cuerpo: { contrasena: 'v04', clave: 'v05', nit: 'v06', nombre: 'v07', telefono: 'v08' },
      req: { headers: { authorization: 'v09', cookie: 'v10' } },
    });
    log.info({ a: { b: { cedula: 'v11', apiKey: 'v12' } } });
    new RegistroNest(log).log({ documento: 'v13' }, 'Contexto');
    expect(lineas).toHaveLength(4);
    expect(lineas.join('')).not.toMatch(/v\d\d/);
  });
});
