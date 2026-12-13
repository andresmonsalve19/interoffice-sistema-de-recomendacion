import {
  APICallError,
  type LanguageModelV4CallOptions,
  type LanguageModelV4StreamPart,
  type LanguageModelV4Usage,
} from '@ai-sdk/provider';
import { simulateReadableStream, streamText } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it, vi } from 'vitest';
import type { ProveedorIA } from '../proveedores.js';
import { ErrorDeIA } from './errores.js';
import {
  crearGateway,
  MENSAJE_PRUEBA,
  type ConfiguracionAgente,
  type PuertosGateway,
} from './gateway.js';
import type { AvisoDeFallo, UsoDeLlamada, UsoSinMedir } from './modelo-con-respaldo.js';

const USO: LanguageModelV4Usage = {
  inputTokens: { total: 12, noCache: 12, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 7, text: 7, reasoning: undefined },
};

const CONVERSACION_SECRETA = 'Mi cédula es 123456 y vivo en la calle 1';

function respuesta(texto: string) {
  return {
    content: [{ type: 'text' as const, text: texto }],
    finishReason: { unified: 'stop' as const, raw: undefined },
    usage: USO,
    warnings: [],
  };
}

function errorHttp(
  estado: number,
  cabeceras: Record<string, string> = {},
  cuerpo = '{"error":"x"}',
) {
  return new APICallError({
    message: `HTTP ${estado}`,
    url: 'https://proveedor.invalid/v1',
    requestBodyValues: { messages: [CONVERSACION_SECRETA] },
    statusCode: estado,
    responseHeaders: cabeceras,
    responseBody: cuerpo,
  });
}

/** Un proveedor que nunca contesta (ni atiende la señal de cancelación). */
const nunca = () => new Promise<never>(() => undefined);

type Comportamiento = (
  llamada: LanguageModelV4CallOptions,
) => Promise<ReturnType<typeof respuesta>>;

function config(parcial: Partial<ConfiguracionAgente> = {}): ConfiguracionAgente {
  return {
    principal: { proveedor: 'OPENAI', modelo: 'principal-1' },
    respaldo: { proveedor: 'ANTHROPIC', modelo: 'respaldo-1' },
    temperatura: 1.5,
    maxTokens: 500,
    prompt: { id: 'prompt-1', contenido: 'Usted es el asesor.' },
    ...parcial,
  };
}

function armar(opciones: {
  configuracion?: ConfiguracionAgente | null;
  claves?: Partial<Record<ProveedorIA, string | null>>;
  modelos: Record<string, Comportamiento>;
  puertos?: Partial<PuertosGateway>;
}) {
  const usos: UsoDeLlamada[] = [];
  const avisos: AvisoDeFallo[] = [];
  const llamadas: Record<string, LanguageModelV4CallOptions[]> = {};
  const clavesUsadas: string[] = [];
  const configuracion = vi.fn((_agente: string) =>
    Promise.resolve(opciones.configuracion === undefined ? config() : opciones.configuracion),
  );
  const clave = vi.fn((proveedor: ProveedorIA) => {
    const claves = { OPENAI: 'sk-o', ANTHROPIC: 'sk-a', GOOGLE: 'sk-g', ...opciones.claves };
    return Promise.resolve(claves[proveedor] ?? null);
  });
  const registrarUso = vi.fn((uso: UsoDeLlamada) => {
    usos.push(uso);
    return Promise.resolve();
  });
  const puertos: PuertosGateway = {
    configuracion,
    clave,
    registrarUso,
    alFallar: (aviso) => avisos.push(aviso),
    esperaBaseMs: 1,
    fabrica: (proveedor, modelo, clave) => {
      clavesUsadas.push(`${proveedor}:${clave}`);
      const comportamiento = opciones.modelos[modelo];
      if (!comportamiento) throw new Error(`modelo sin simular: ${modelo}`);
      llamadas[modelo] = [];
      return new MockLanguageModelV4({
        provider: proveedor.toLowerCase(),
        modelId: modelo,
        doGenerate: (llamada) => {
          llamadas[modelo]!.push(llamada);
          return comportamiento(llamada);
        },
      });
    },
    ...opciones.puertos,
  };
  return {
    gateway: crearGateway(puertos),
    puertos,
    configuracion,
    clave,
    registrarUso,
    usos,
    avisos,
    llamadas,
    clavesUsadas,
  };
}

const MENSAJES = [{ role: 'user' as const, content: CONVERSACION_SECRETA }];

describe('crearGateway.preparar', () => {
  it('falla si el agente no está configurado', async () => {
    const { gateway } = armar({ configuracion: null, modelos: {} });
    await expect(gateway.preparar('ASESOR')).rejects.toMatchObject({
      codigo: 'SIN_CONFIGURACION',
    });
  });

  it('falla si el agente no tiene prompt activo', async () => {
    const { gateway } = armar({ configuracion: config({ prompt: null }), modelos: {} });
    await expect(gateway.preparar('ASESOR')).rejects.toMatchObject({ codigo: 'SIN_PROMPT' });
  });

  it('entrega el prompt activo y los ajustes, con reintentos del SDK en 0 y sin telemetría', async () => {
    const { gateway } = armar({ modelos: {} });
    const preparado = await gateway.preparar('ASESOR', { conversacionId: 'c-1' });
    expect(preparado.system).toBe('Usted es el asesor.');
    expect(preparado.promptVersionId).toBe('prompt-1');
    expect(preparado.ajustes).toEqual({
      temperature: 1.5,
      maxOutputTokens: 500,
      maxRetries: 0,
      telemetry: { isEnabled: false },
      experimental_download: expect.any(Function) as unknown,
    });
  });

  it('no descarga archivos por URL desde el servidor (SSRF)', async () => {
    const { gateway, llamadas } = armar({
      modelos: { 'principal-1': () => Promise.resolve(respuesta('no debería')) },
    });
    const { ajustes } = await gateway.preparar('ASESOR');
    await expect(ajustes.experimental_download([])).resolves.toEqual([]);
    await expect(
      ajustes.experimental_download([
        { url: new URL('http://postgres:5432/'), isUrlSupportedByModel: false },
      ]),
    ).rejects.toBeInstanceOf(ErrorDeIA);
    await expect(
      gateway.generarTexto('ASESOR', {
        mensajes: [
          {
            role: 'user',
            content: [{ type: 'image', image: new URL('http://postgres:5432/x.png') }],
          },
        ],
      }),
    ).rejects.toMatchObject({ codigo: 'PROVEEDOR' });
    expect(llamadas['principal-1']).toBeUndefined();
  });

  it('lee la configuración en cada llamada: un cambio en el panel vale sin desplegar', async () => {
    const respuestas = {
      'principal-1': () => Promise.resolve(respuesta('de OpenAI')),
      'gemini-x': () => Promise.resolve(respuesta('de Google')),
    };
    const { gateway, configuracion } = armar({ modelos: respuestas });
    const primero = await gateway.generarTexto('ASESOR', { mensajes: MENSAJES });
    configuracion.mockResolvedValueOnce(
      config({ principal: { proveedor: 'GOOGLE', modelo: 'gemini-x' } }),
    );
    const segundo = await gateway.generarTexto('ASESOR', { mensajes: MENSAJES });
    expect(primero.texto).toBe('de OpenAI');
    expect(segundo).toMatchObject({
      texto: 'de Google',
      respondio: { proveedor: 'GOOGLE', modelo: 'gemini-x', respaldo: false },
    });
  });
});

describe('crearGateway.probar', () => {
  it('manda solo el mensaje fijo, sin el prompt del agente y con un tope de 32 tokens', async () => {
    const { gateway, llamadas, configuracion } = armar({
      configuracion: config({ prompt: null }),
      modelos: { 'principal-1': () => Promise.resolve(respuesta('listo')) },
    });
    const resultado = await gateway.probar('ASESOR');
    expect(resultado.texto).toBe('listo');
    // El servidor sabe que es la prueba del panel: el tope de presupuesto no la detiene.
    expect(configuracion).toHaveBeenCalledWith('ASESOR', 'PRUEBA');
    const enviado = llamadas['principal-1']?.[0];
    expect(enviado?.maxOutputTokens).toBe(32);
    expect(enviado?.prompt).toEqual([
      { role: 'user', content: [{ type: 'text', text: MENSAJE_PRUEBA }] },
    ]);
  });

  it('prueba otro modelo (el económico) sin respaldo si se pide', async () => {
    const { gateway, llamadas, usos } = armar({
      modelos: { 'barato-1': () => Promise.reject(new Error('caído')), 'respaldo-1': nunca },
    });
    await expect(
      gateway.probar('ASESOR', { modelo: { proveedor: 'GOOGLE', modelo: 'barato-1' } }),
    ).rejects.toMatchObject({ codigo: 'PROVEEDOR' });
    expect(llamadas['barato-1']?.length).toBeGreaterThan(0);
    expect(llamadas['principal-1']).toBeUndefined();
    expect(llamadas['respaldo-1']).toBeUndefined();
    expect(usos).toEqual([]);
  });

  it('no sube el tope del agente si es menor que el de la prueba', async () => {
    const { gateway, llamadas } = armar({
      configuracion: config({ maxTokens: 16 }),
      modelos: { 'principal-1': () => Promise.resolve(respuesta('ok')) },
    });
    await gateway.probar('ASESOR');
    expect(llamadas['principal-1']![0]!.maxOutputTokens).toBe(16);
  });

  it('generarTexto siempre exige el prompt activo', async () => {
    const { gateway } = armar({ configuracion: config({ prompt: null }), modelos: {} });
    await expect(gateway.generarTexto('ASESOR', { mensajes: MENSAJES })).rejects.toMatchObject({
      codigo: 'SIN_PROMPT',
    });
  });

  it('con un plazo por intento menor, el respaldo alcanza dentro del tiempo total', async () => {
    const { gateway, avisos } = armar({
      modelos: { 'principal-1': nunca, 'respaldo-1': () => Promise.resolve(respuesta('listo')) },
    });
    const resultado = await gateway.probar('ASESOR', {
      tiempoPorIntentoMs: 30,
      tiempoMaximoMs: 2_000,
    });
    expect(resultado.respondio.respaldo).toBe(true);
    expect(avisos[0]).toMatchObject({ motivo: 'tiempo', siguiente: 'respaldo' });
  });
});

describe('crearGateway.generarTexto', () => {
  it('responde con el principal y registra el uso de la llamada', async () => {
    const { gateway, usos, llamadas, clavesUsadas } = armar({
      modelos: { 'principal-1': () => Promise.resolve(respuesta('Hola')) },
    });
    const resultado = await gateway.generarTexto('ASESOR', {
      mensajes: MENSAJES,
      conversacionId: 'c-1',
    });
    expect(resultado).toEqual({
      texto: 'Hola',
      respondio: { proveedor: 'OPENAI', modelo: 'principal-1', respaldo: false },
      tokensEntrada: 12,
      tokensSalida: 7,
      promptVersionId: 'prompt-1',
    });
    expect(usos).toEqual([
      {
        agente: 'ASESOR',
        proveedor: 'OPENAI',
        modelo: 'principal-1',
        tokensEntrada: 12,
        tokensSalida: 7,
        tokensCacheLectura: 0,
        tokensCacheEscritura: 0,
        conversacionId: 'c-1',
        respaldo: false,
      },
    ]);
    expect(llamadas['principal-1']![0]).toMatchObject({ temperature: 1.5, maxOutputTokens: 500 });
    // La clave del respaldo no se descifra si no hace falta.
    expect(clavesUsadas).toEqual(['OPENAI:sk-o']);
  });

  it('registra los tokens de la caché, sin pasar del total de entrada', async () => {
    const conCache = (cacheRead: number, cacheWrite: number) => () =>
      Promise.resolve({
        ...respuesta('ok'),
        usage: { ...USO, inputTokens: { total: 12, noCache: 2, cacheRead, cacheWrite } },
      });
    const { gateway, usos } = armar({ modelos: { 'principal-1': conCache(8, 2) } });
    await gateway.generarTexto('ASESOR', { mensajes: MENSAJES });
    expect(usos[0]).toMatchObject({ tokensCacheLectura: 8, tokensCacheEscritura: 2 });

    // Un proveedor que contara la caché aparte del total no rompe el registro ni cobra de
    // menos: la entrada es la suma de las partes (2 + 20 + 5).
    const otro = armar({ modelos: { 'principal-1': conCache(20, 5) } });
    await otro.gateway.generarTexto('ASESOR', { mensajes: MENSAJES });
    expect(otro.usos[0]).toMatchObject({
      tokensEntrada: 27,
      tokensCacheLectura: 20,
      tokensCacheEscritura: 5,
    });
  });

  it('recorta la temperatura al máximo de Anthropic (1)', async () => {
    const { gateway, llamadas } = armar({
      configuracion: config({ principal: { proveedor: 'ANTHROPIC', modelo: 'claude-x' } }),
      modelos: { 'claude-x': () => Promise.resolve(respuesta('ok')) },
    });
    await gateway.generarTexto('ASESOR', { mensajes: MENSAJES });
    expect(llamadas['claude-x']![0]!.temperature).toBe(1);
  });

  it('reintenta un 503 dos veces y luego pasa al respaldo', async () => {
    const { gateway, usos, avisos, llamadas } = armar({
      modelos: {
        'principal-1': () => Promise.reject(errorHttp(503)),
        'respaldo-1': () => Promise.resolve(respuesta('del respaldo')),
      },
    });
    const resultado = await gateway.generarTexto('ASESOR', { mensajes: MENSAJES });
    expect(resultado.respondio).toEqual({
      proveedor: 'ANTHROPIC',
      modelo: 'respaldo-1',
      respaldo: true,
    });
    expect(llamadas['principal-1']).toHaveLength(3);
    expect(avisos.map((aviso) => aviso.siguiente)).toEqual([
      'reintentar',
      'reintentar',
      'respaldo',
    ]);
    expect(avisos[2]).toMatchObject({ estadoHttp: 503, motivo: 'http', llamadas: 3 });
    expect(usos).toEqual([expect.objectContaining({ modelo: 'respaldo-1', respaldo: true })]);
  });

  it('una clave rechazada (401) no se reintenta: pasa directo al respaldo', async () => {
    const { gateway, llamadas } = armar({
      modelos: {
        'principal-1': () => Promise.reject(errorHttp(401)),
        'respaldo-1': () => Promise.resolve(respuesta('ok')),
      },
    });
    await gateway.generarTexto('ASESOR', { mensajes: MENSAJES });
    expect(llamadas['principal-1']).toHaveLength(1);
  });

  it('si el proveedor pide esperar demasiado, pasa al respaldo sin esperar', async () => {
    const { gateway, llamadas, avisos } = armar({
      modelos: {
        'principal-1': () => Promise.reject(errorHttp(429, { 'retry-after': '60' })),
        'respaldo-1': () => Promise.resolve(respuesta('ok')),
      },
    });
    await gateway.generarTexto('ASESOR', { mensajes: MENSAJES });
    expect(llamadas['principal-1']).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ estadoHttp: 429, siguiente: 'respaldo' });
  });

  it('sin clave del principal usa el respaldo; sin ninguna, SIN_CLAVE', async () => {
    const conRespaldo = armar({
      claves: { OPENAI: null },
      modelos: { 'respaldo-1': () => Promise.resolve(respuesta('ok')) },
    });
    const resultado = await conRespaldo.gateway.generarTexto('ASESOR', { mensajes: MENSAJES });
    expect(resultado.respondio.respaldo).toBe(true);
    expect(conRespaldo.avisos[0]).toMatchObject({ motivo: 'sin_clave', siguiente: 'respaldo' });

    const sinNinguna = armar({ claves: { OPENAI: null, ANTHROPIC: null }, modelos: {} });
    await expect(
      sinNinguna.gateway.generarTexto('ASESOR', { mensajes: MENSAJES }),
    ).rejects.toMatchObject({ codigo: 'SIN_CLAVE' });
  });

  it('una clave que no se puede leer pasa al respaldo y dice por qué, sin el mensaje', async () => {
    const { gateway, clave, avisos } = armar({
      modelos: { 'respaldo-1': () => Promise.resolve(respuesta('ok')) },
    });
    class OperationError extends Error {
      override name = 'OperationError';
    }
    clave.mockRejectedValueOnce(new OperationError('otra versión de la llave maestra'));
    const resultado = await gateway.generarTexto('ASESOR', { mensajes: MENSAJES });
    expect(resultado.respondio.respaldo).toBe(true);
    expect(avisos[0]).toMatchObject({
      motivo: 'clave_ilegible',
      causa: 'OperationError',
      siguiente: 'respaldo',
    });
    expect(JSON.stringify(avisos)).not.toContain('llave maestra');
  });

  it('si la fábrica falla, pasa al respaldo dentro del manejo de errores', async () => {
    const { gateway, avisos } = armar({
      // Sin `principal-1` simulado: la fábrica de la prueba lanza un error.
      modelos: { 'respaldo-1': () => Promise.resolve(respuesta('ok')) },
    });
    const resultado = await gateway.generarTexto('ASESOR', { mensajes: MENSAJES });
    expect(resultado.respondio.respaldo).toBe(true);
    expect(avisos[0]).toMatchObject({ motivo: 'otro', causa: 'Error', llamadas: 0 });
  });

  it('un nombre de modelo inválido en la BD no llega al proveedor ni descifra su clave', async () => {
    const { gateway, avisos, clavesUsadas } = armar({
      configuracion: config({ principal: { proveedor: 'GOOGLE', modelo: 'models/../x' } }),
      modelos: { 'respaldo-1': () => Promise.resolve(respuesta('ok')) },
    });
    await gateway.generarTexto('ASESOR', { mensajes: MENSAJES });
    expect(avisos[0]).toMatchObject({ motivo: 'modelo_invalido', proveedor: 'GOOGLE' });
    expect(clavesUsadas).toEqual(['ANTHROPIC:sk-a']);
  });

  it('un 429 por saldo agotado no se reintenta', async () => {
    const { gateway, llamadas } = armar({
      modelos: {
        'principal-1': () =>
          Promise.reject(errorHttp(429, {}, '{"error":{"code":"insufficient_quota"}}')),
        'respaldo-1': () => Promise.resolve(respuesta('ok')),
      },
    });
    await gateway.generarTexto('ASESOR', { mensajes: MENSAJES });
    expect(llamadas['principal-1']).toHaveLength(1);
  });

  it('respeta retry-after-ms y una fecha lejana en retry-after', async () => {
    let veces = 0;
    const corto = armar({
      modelos: {
        'principal-1': () =>
          ++veces === 1
            ? Promise.reject(errorHttp(429, { 'retry-after-ms': '5' }))
            : Promise.resolve(respuesta('ok')),
      },
    });
    const resultado = await corto.gateway.generarTexto('ASESOR', { mensajes: MENSAJES });
    expect(resultado.respondio.respaldo).toBe(false);
    expect(corto.llamadas['principal-1']).toHaveLength(2);

    const fecha = new Date(Date.now() + 120_000).toUTCString();
    const lejano = armar({
      modelos: {
        'principal-1': () => Promise.reject(errorHttp(503, { 'retry-after': fecha })),
        'respaldo-1': () => Promise.resolve(respuesta('ok')),
      },
    });
    await lejano.gateway.generarTexto('ASESOR', { mensajes: MENSAJES });
    expect(lejano.llamadas['principal-1']).toHaveLength(1);
  });

  it('un principal que no contesta a tiempo pasa al respaldo sin reintentar', async () => {
    const { gateway, avisos, llamadas } = armar({
      modelos: { 'principal-1': nunca, 'respaldo-1': () => Promise.resolve(respuesta('ok')) },
      puertos: { tiempoPorIntentoMs: 30 },
    });
    const resultado = await gateway.generarTexto('ASESOR', { mensajes: MENSAJES });
    expect(resultado.respondio.respaldo).toBe(true);
    expect(llamadas['principal-1']).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ motivo: 'tiempo', llamadas: 1, siguiente: 'respaldo' });
  });

  it('si ninguno contesta a tiempo, TIEMPO; si se acaba el tiempo total, también', async () => {
    const porIntento = armar({
      modelos: { 'principal-1': nunca, 'respaldo-1': nunca },
      puertos: { tiempoPorIntentoMs: 20 },
    });
    await expect(
      porIntento.gateway.generarTexto('ASESOR', { mensajes: MENSAJES }),
    ).rejects.toMatchObject({ codigo: 'TIEMPO' });

    const total = armar({ modelos: { 'principal-1': nunca, 'respaldo-1': nunca } });
    await expect(
      total.gateway.generarTexto('ASESOR', { mensajes: MENSAJES, tiempoMaximoMs: 30 }),
    ).rejects.toMatchObject({ codigo: 'TIEMPO' });
  });

  it('cancelar durante la espera entre reintentos corta enseguida', async () => {
    const controlador = new AbortController();
    const { gateway, llamadas } = armar({
      modelos: {
        'principal-1': () => Promise.reject(errorHttp(503, { 'retry-after-ms': '5000' })),
        'respaldo-1': () => Promise.resolve(respuesta('no debería')),
      },
    });
    setTimeout(() => controlador.abort(), 20);
    const inicio = Date.now();
    await expect(
      gateway.generarTexto('ASESOR', { mensajes: MENSAJES, senal: controlador.signal }),
    ).rejects.toMatchObject({
      codigo: 'CANCELADA',
      intentos: [{ modelo: 'principal-1', estadoHttp: 503, llamadas: 1 }],
    });
    expect(Date.now() - inicio).toBeLessThan(2000);
    expect(llamadas['respaldo-1']).toBeUndefined();
  });

  it('si el tiempo total se acaba durante el respaldo, TIEMPO conserva los intentos', async () => {
    const { gateway } = armar({
      modelos: { 'principal-1': nunca, 'respaldo-1': nunca },
      // Márgenes amplios: con la máquina cargada, un temporizador de pocos ms llega tarde y el
      // tiempo total se acaba antes de pasar al respaldo.
      puertos: { tiempoPorIntentoMs: 200 },
    });
    await expect(
      gateway.generarTexto('ASESOR', { mensajes: MENSAJES, tiempoMaximoMs: 350 }),
    ).rejects.toMatchObject({
      codigo: 'TIEMPO',
      intentos: [
        { modelo: 'principal-1', motivo: 'tiempo', llamadas: 1 },
        { modelo: 'respaldo-1', motivo: 'tiempo', llamadas: 1 },
      ],
    });
  });

  it('si fallan los dos, ErrorDeIA PROVEEDOR sin la conversación ni la causa', async () => {
    const { gateway } = armar({
      modelos: {
        'principal-1': () => Promise.reject(errorHttp(400)),
        'respaldo-1': () => Promise.reject(errorHttp(500)),
      },
    });
    const error = await gateway
      .generarTexto('ASESOR', { mensajes: MENSAJES })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ErrorDeIA);
    const errorIA = error as ErrorDeIA;
    expect(errorIA.codigo).toBe('PROVEEDOR');
    expect(errorIA.cause).toBeUndefined();
    expect(errorIA.intentos).toEqual([
      { proveedor: 'OPENAI', modelo: 'principal-1', motivo: 'http', estadoHttp: 400, llamadas: 1 },
      {
        proveedor: 'ANTHROPIC',
        modelo: 'respaldo-1',
        motivo: 'http',
        estadoHttp: 500,
        llamadas: 3,
      },
    ]);
    expect(JSON.stringify(errorIA)).not.toContain('123456');
    expect(errorIA.message).not.toContain('123456');
  });

  it('sin respaldo, o con el mismo modelo de respaldo, solo usa el principal', async () => {
    for (const respaldo of [null, { proveedor: 'OPENAI' as const, modelo: 'principal-1' }]) {
      const { gateway, llamadas } = armar({
        configuracion: config({ respaldo }),
        modelos: {
          'principal-1': () => Promise.reject(errorHttp(404)),
        },
      });
      await expect(gateway.generarTexto('ASESOR', { mensajes: MENSAJES })).rejects.toMatchObject({
        codigo: 'PROVEEDOR',
      });
      expect(llamadas['principal-1']).toHaveLength(1);
    }
  });

  it('una llamada cancelada no pasa al respaldo', async () => {
    const controlador = new AbortController();
    const { gateway, llamadas } = armar({
      modelos: {
        'principal-1': () => {
          controlador.abort();
          return Promise.reject(errorHttp(503));
        },
        'respaldo-1': () => Promise.resolve(respuesta('no debería')),
      },
    });
    await expect(
      gateway.generarTexto('ASESOR', { mensajes: MENSAJES, senal: controlador.signal }),
    ).rejects.toMatchObject({ codigo: 'CANCELADA' });
    expect(llamadas['respaldo-1']).toBeUndefined();
  });

  it('un error al registrar el uso no tumba la respuesta', async () => {
    const { gateway, puertos, registrarUso } = armar({
      modelos: { 'principal-1': () => Promise.resolve(respuesta('ok')) },
    });
    const alFallarRegistro = vi.fn();
    puertos.alFallarRegistro = alFallarRegistro;
    registrarUso.mockRejectedValueOnce(new Error('BD caída'));
    const resultado = await gateway.generarTexto('ASESOR', { mensajes: MENSAJES });
    expect(resultado.texto).toBe('ok');
    expect(alFallarRegistro).toHaveBeenCalledTimes(1);
  });
});

describe('streaming', () => {
  function flujo(partes: LanguageModelV4StreamPart[]) {
    return { stream: simulateReadableStream({ chunks: partes }) };
  }

  const TEXTO: LanguageModelV4StreamPart[] = [
    { type: 'text-start', id: 't' },
    { type: 'text-delta', id: 't', delta: 'Hola' },
    { type: 'text-end', id: 't' },
    { type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage: USO },
  ];

  function armarFlujo(
    principal: (
      llamada: LanguageModelV4CallOptions,
    ) => Promise<{ stream: ReadableStream<LanguageModelV4StreamPart> }>,
    extra: Partial<PuertosGateway> = {},
  ) {
    const usos: UsoDeLlamada[] = [];
    const avisos: AvisoDeFallo[] = [];
    const sinMedir: UsoSinMedir[] = [];
    let abiertos = 0;
    const gateway = crearGateway({
      configuracion: () => Promise.resolve(config()),
      clave: () => Promise.resolve('sk'),
      registrarUso: (uso) => {
        usos.push(uso);
        return Promise.resolve();
      },
      alFallar: (aviso) => avisos.push(aviso),
      alUsoSinMedir: (aviso) => sinMedir.push(aviso),
      esperaBaseMs: 1,
      fabrica: (_proveedor, modelo) =>
        new MockLanguageModelV4({
          doStream:
            modelo === 'principal-1'
              ? (llamada) => {
                  abiertos++;
                  return principal(llamada);
                }
              : () => Promise.resolve(flujo(TEXTO)),
        }),
      ...extra,
    });
    return { gateway, usos, avisos, sinMedir, abiertos: () => abiertos };
  }

  /** Un flujo que entrega las partes y luego se rompe con una excepción (p. ej., socket). */
  function flujoRoto(partes: LanguageModelV4StreamPart[], error: Error) {
    const pendientes = [...partes];
    return {
      // Por demanda: `error()` descarta lo que esté en cola, así que se rompe después de leerlo.
      stream: new ReadableStream<LanguageModelV4StreamPart>({
        pull(controlador) {
          const parte = pendientes.shift();
          if (parte) controlador.enqueue(parte);
          else controlador.error(error);
        },
      }),
    };
  }

  const LLAMADA: LanguageModelV4CallOptions = {
    prompt: [{ role: 'user', content: [{ type: 'text', text: 'hola' }] }],
  };

  it('pasa al respaldo si el principal falla al abrir el flujo, y mide al terminar', async () => {
    const { gateway, usos } = armarFlujo(() => Promise.reject(errorHttp(500)));
    const preparado = await gateway.preparar('ASESOR', { conversacionId: 'c-2' });
    const resultado = streamText({
      model: preparado.modelo,
      system: preparado.system,
      messages: MENSAJES,
      ...preparado.ajustes,
    });
    expect(await resultado.text).toBe('Hola');
    expect(preparado.modelo.respondio).toMatchObject({ respaldo: true });
    expect(usos).toEqual([
      expect.objectContaining({ modelo: 'respaldo-1', conversacionId: 'c-2', tokensSalida: 7 }),
    ]);
  });

  it('un error a mitad del flujo llega saneado como ErrorDeIA', async () => {
    const { gateway } = armarFlujo(() =>
      Promise.resolve(
        flujo([
          { type: 'text-start', id: 't' },
          { type: 'text-delta', id: 't', delta: 'Ho' },
          { type: 'error', error: errorHttp(500) },
        ]),
      ),
    );
    const preparado = await gateway.preparar('ASESOR');
    const errores: unknown[] = [];
    const resultado = streamText({
      model: preparado.modelo,
      messages: MENSAJES,
      ...preparado.ajustes,
      onError: ({ error }) => {
        errores.push(error);
      },
    });
    await resultado.consumeStream();
    expect(errores).toHaveLength(1);
    expect(errores[0]).toBeInstanceOf(ErrorDeIA);
    expect(JSON.stringify(errores[0])).not.toContain('123456');
  });

  it('un error al comienzo del flujo (overloaded con 200) reintenta y pasa al respaldo', async () => {
    const { gateway, usos, avisos, abiertos } = armarFlujo(() =>
      Promise.resolve(
        flujo([
          { type: 'stream-start', warnings: [] },
          { type: 'error', error: { type: 'overloaded_error', message: CONVERSACION_SECRETA } },
        ]),
      ),
    );
    const preparado = await gateway.preparar('ASESOR');
    const resultado = streamText({
      model: preparado.modelo,
      messages: MENSAJES,
      ...preparado.ajustes,
    });
    expect(await resultado.text).toBe('Hola');
    expect(preparado.modelo.respondio).toMatchObject({ respaldo: true });
    expect(abiertos()).toBe(3);
    expect(avisos.map((aviso) => aviso.siguiente)).toEqual([
      'reintentar',
      'reintentar',
      'respaldo',
    ]);
    expect(usos).toEqual([expect.objectContaining({ modelo: 'respaldo-1' })]);
    expect(JSON.stringify(avisos)).not.toContain('123456');
  });

  it('un flujo que no manda contenido a tiempo pasa al respaldo', async () => {
    const { gateway, avisos } = armarFlujo(
      () =>
        Promise.resolve({
          stream: new ReadableStream<LanguageModelV4StreamPart>({
            start(controlador) {
              controlador.enqueue({ type: 'stream-start', warnings: [] });
            },
          }),
        }),
      { tiempoPorIntentoMs: 30 },
    );
    const preparado = await gateway.preparar('ASESOR');
    const resultado = streamText({
      model: preparado.modelo,
      messages: MENSAJES,
      ...preparado.ajustes,
    });
    expect(await resultado.text).toBe('Hola');
    expect(avisos[0]).toMatchObject({ motivo: 'tiempo', siguiente: 'respaldo' });
  });

  it('el plazo del intento no corta un flujo que ya empezó', async () => {
    let senal: AbortSignal | undefined;
    const { gateway } = armarFlujo(
      (llamada) => {
        senal = llamada.abortSignal;
        return Promise.resolve({
          // El primer trozo llega con holgura antes del plazo y el flujo entero, después.
          stream: simulateReadableStream({ chunks: TEXTO, chunkDelayInMs: 60 }),
        });
      },
      { tiempoPorIntentoMs: 150 },
    );
    const preparado = await gateway.preparar('ASESOR');
    const resultado = streamText({
      model: preparado.modelo,
      messages: MENSAJES,
      ...preparado.ajustes,
    });
    expect(await resultado.text).toBe('Hola');
    expect(preparado.modelo.respondio).toMatchObject({ respaldo: false });
    // El flujo duró más que el plazo y su señal sigue sin abortar.
    expect(senal?.aborted).toBe(false);
  });

  it('un flujo que llega después del plazo se cancela', async () => {
    let cancelado = false;
    const { gateway } = armarFlujo(
      () =>
        new Promise((resolver) =>
          setTimeout(() => {
            resolver({
              stream: new ReadableStream<LanguageModelV4StreamPart>({
                start(controlador) {
                  controlador.enqueue({ type: 'stream-start', warnings: [] });
                },
                cancel() {
                  cancelado = true;
                },
              }),
            });
            // Margen amplio frente al plazo: con todas las pruebas del repo en paralelo, los
            // temporizadores se atrasan, y el respaldo también necesita tiempo para responder.
          }, 1200),
        ),
      { tiempoPorIntentoMs: 150 },
    );
    const preparado = await gateway.preparar('ASESOR');
    const resultado = streamText({
      model: preparado.modelo,
      messages: MENSAJES,
      ...preparado.ajustes,
    });
    expect(await resultado.text).toBe('Hola');
    await vi.waitFor(
      () => {
        expect(cancelado).toBe(true);
      },
      { timeout: 3000 },
    );
  });

  it('una excepción a mitad del flujo llega saneada, se avisa y el uso queda sin medir', async () => {
    let veces = 0;
    const { gateway, avisos, sinMedir } = armarFlujo(() =>
      ++veces < 3
        ? Promise.reject(errorHttp(503))
        : Promise.resolve(
            flujoRoto(
              [
                { type: 'text-start', id: 't' },
                { type: 'text-delta', id: 't', delta: 'Ho' },
              ],
              new TypeError(`terminated ${CONVERSACION_SECRETA}`),
            ),
          ),
    );
    const preparado = await gateway.preparar('ASESOR');
    const errores: unknown[] = [];
    const resultado = streamText({
      model: preparado.modelo,
      messages: MENSAJES,
      ...preparado.ajustes,
      onError: ({ error }) => {
        errores.push(error);
      },
    });
    await resultado.consumeStream();
    expect(errores).toHaveLength(1);
    expect(errores[0]).toBeInstanceOf(ErrorDeIA);
    expect((errores[0] as ErrorDeIA).message).not.toContain('123456');
    // El aviso lleva las llamadas reales a ese modelo.
    expect(avisos.at(-1)).toMatchObject({ siguiente: 'rendirse', llamadas: 3, respaldo: false });
    expect(sinMedir).toEqual([expect.objectContaining({ motivo: 'interrumpida' })]);
  });

  it('avisa si quien lee corta el flujo antes de la parte finish', async () => {
    const { gateway, sinMedir, usos } = armarFlujo(() =>
      Promise.resolve({ stream: simulateReadableStream({ chunks: TEXTO, chunkDelayInMs: 20 }) }),
    );
    const preparado = await gateway.preparar('ASESOR');
    const { stream } = await preparado.modelo.doStream(LLAMADA);
    const lector = stream.getReader();
    await lector.read();
    await lector.cancel();
    expect(sinMedir).toEqual([expect.objectContaining({ motivo: 'cancelada' })]);
    expect(usos).toEqual([]);
  });

  it('avisa si el proveedor no manda los tokens o el flujo termina sin finish', async () => {
    const sinTokens = armarFlujo(() =>
      Promise.resolve(
        flujo([
          { type: 'text-delta', id: 't', delta: 'Hola' },
          {
            type: 'finish',
            finishReason: { unified: 'stop', raw: undefined },
            usage: {
              inputTokens: {
                total: undefined,
                noCache: undefined,
                cacheRead: undefined,
                cacheWrite: undefined,
              },
              outputTokens: { total: undefined, text: undefined, reasoning: undefined },
            },
          },
        ]),
      ),
    );
    const preparado = await sinTokens.gateway.preparar('ASESOR');
    await streamText({
      model: preparado.modelo,
      messages: MENSAJES,
      ...preparado.ajustes,
    }).consumeStream();
    expect(sinTokens.sinMedir).toEqual([expect.objectContaining({ motivo: 'sin_conteo' })]);
    expect(sinTokens.usos).toEqual([
      expect.objectContaining({ tokensEntrada: 0, tokensSalida: 0 }),
    ]);

    const sinFinal = armarFlujo(() =>
      Promise.resolve(flujo([{ type: 'text-delta', id: 't', delta: 'Hola' }])),
    );
    const otro = await sinFinal.gateway.preparar('ASESOR');
    const { stream } = await otro.modelo.doStream(LLAMADA);
    const lector = stream.getReader();
    while (!(await lector.read()).done) {
      // Se lee hasta el final.
    }
    expect(sinFinal.sinMedir).toEqual([expect.objectContaining({ motivo: 'sin_cierre' })]);
  });
});
