import {
  APICallError,
  type LanguageModelV4CallOptions,
  type LanguageModelV4StreamPart,
} from '@ai-sdk/provider';
import { simulateReadableStream, streamText } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it, vi } from 'vitest';
import type { ProveedorIA } from '../proveedores.js';
import { ErrorDeIA } from './errores.js';
import { crearGateway, type ConfiguracionAgente, type PuertosGateway } from './gateway.js';
import type { AvisoDeFallo, UsoDeLlamada } from './modelo-con-respaldo.js';

const USO = {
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

function errorHttp(estado: number, cabeceras: Record<string, string> = {}) {
  return new APICallError({
    message: `HTTP ${estado}`,
    url: 'https://proveedor.invalid/v1',
    requestBodyValues: { messages: [CONVERSACION_SECRETA] },
    statusCode: estado,
    responseHeaders: cabeceras,
    responseBody: '{"error":"x"}',
  });
}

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

  it('sin prompt (prueba del panel) responde sin el prompt aunque el agente no tenga uno', async () => {
    const { gateway, llamadas } = armar({
      configuracion: config({ prompt: null }),
      modelos: { 'principal-1': () => Promise.resolve(respuesta('listo')) },
    });
    const resultado = await gateway.generarTexto('ASESOR', {
      mensajes: [{ role: 'user', content: 'Responda: listo' }],
      sinPrompt: true,
      maxTokens: 32,
    });
    expect(resultado.texto).toBe('listo');
    const enviado = llamadas['principal-1']?.[0];
    expect(enviado?.maxOutputTokens).toBe(32);
    expect(enviado?.prompt.some((m) => m.role === 'system')).toBe(false);
  });

  it('entrega el prompt activo y los ajustes del agente, con los reintentos del SDK en 0', async () => {
    const { gateway } = armar({ modelos: {} });
    const preparado = await gateway.preparar('ASESOR', { conversacionId: 'c-1' });
    expect(preparado.system).toBe('Usted es el asesor.');
    expect(preparado.promptVersionId).toBe('prompt-1');
    expect(preparado.ajustes).toEqual({ temperature: 1.5, maxOutputTokens: 500, maxRetries: 0 });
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
    });
    expect(usos).toEqual([
      {
        agente: 'ASESOR',
        proveedor: 'OPENAI',
        modelo: 'principal-1',
        tokensEntrada: 12,
        tokensSalida: 7,
        conversacionId: 'c-1',
        respaldo: false,
      },
    ]);
    expect(llamadas['principal-1']![0]).toMatchObject({ temperature: 1.5, maxOutputTokens: 500 });
    // La clave del respaldo no se descifra si no hace falta.
    expect(clavesUsadas).toEqual(['OPENAI:sk-o']);
  });

  it('recorta la temperatura al máximo de Anthropic (1)', async () => {
    const { gateway, llamadas } = armar({
      configuracion: config({ principal: { proveedor: 'ANTHROPIC', modelo: 'claude-x' } }),
      modelos: { 'claude-x': () => Promise.resolve(respuesta('ok')) },
    });
    await gateway.generarTexto('ASESOR', { mensajes: MENSAJES });
    expect(llamadas['claude-x']![0]!.temperature).toBe(1);
  });

  it('un tope de tokens menor no sube el del agente', async () => {
    const { gateway, llamadas } = armar({
      modelos: { 'principal-1': () => Promise.resolve(respuesta('ok')) },
    });
    // Cada llamada crea su cliente: se mira la última.
    await gateway.generarTexto('ASESOR', { mensajes: MENSAJES, maxTokens: 16 });
    expect(llamadas['principal-1']![0]!.maxOutputTokens).toBe(16);
    await gateway.generarTexto('ASESOR', { mensajes: MENSAJES, maxTokens: 9000 });
    expect(llamadas['principal-1']![0]!.maxOutputTokens).toBe(500);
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

  it('una clave que no se puede descifrar cuenta como sin clave', async () => {
    const { gateway, clave } = armar({
      modelos: { 'respaldo-1': () => Promise.resolve(respuesta('ok')) },
    });
    clave.mockRejectedValueOnce(new Error('otra versión de la llave maestra'));
    const resultado = await gateway.generarTexto('ASESOR', { mensajes: MENSAJES });
    expect(resultado.respondio.respaldo).toBe(true);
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

  function armarFlujo(principal: () => Promise<ReturnType<typeof flujo>>) {
    const usos: UsoDeLlamada[] = [];
    const gateway = crearGateway({
      configuracion: () => Promise.resolve(config()),
      clave: () => Promise.resolve('sk'),
      registrarUso: (uso) => {
        usos.push(uso);
        return Promise.resolve();
      },
      esperaBaseMs: 1,
      fabrica: (_proveedor, modelo) =>
        new MockLanguageModelV4({
          doStream: modelo === 'principal-1' ? principal : () => Promise.resolve(flujo(TEXTO)),
        }),
    });
    return { gateway, usos };
  }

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
});
