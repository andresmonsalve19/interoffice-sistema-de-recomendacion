import { describe, expect, it, vi } from 'vitest';
import {
  filasDeLaLista,
  type FilaReferencia,
  guardarReferencia,
  lectorLista,
} from './referencia.js';

/** Entradas con la forma de la lista de LiteLLM (vista el 2026-12-18), con valores de prueba. */
const LISTA = {
  sample_spec: {
    litellm_provider: 'one of https://docs.litellm.ai/docs/providers',
    mode: 'one of: chat, embedding',
    input_cost_per_token: 0,
    output_cost_per_token: 0,
  },
  'gpt-prueba-mini': {
    litellm_provider: 'openai',
    mode: 'chat',
    input_cost_per_token: 7.5e-7,
    output_cost_per_token: 4.5e-6,
    cache_read_input_token_cost: 7.5e-8,
  },
  'text-embedding-prueba': {
    litellm_provider: 'openai',
    mode: 'embedding',
    input_cost_per_token: 2e-8,
    output_cost_per_token: 0,
  },
  'claude-prueba-4': {
    litellm_provider: 'anthropic',
    mode: 'chat',
    input_cost_per_token: 3e-6,
    output_cost_per_token: 1.5e-5,
    cache_read_input_token_cost: 3e-7,
    cache_creation_input_token_cost: 3.75e-6,
  },
  'gemini/gemini-prueba-flash': {
    litellm_provider: 'gemini',
    mode: 'chat',
    input_cost_per_token: 3e-7,
    output_cost_per_token: 2.5e-6,
  },
  // Lo que no se guarda: otro proveedor, otro tipo, sin el prefijo, precio fuera de rango, nombre
  // que el gateway no aceptaría y un modelo de conversación sin precio de salida.
  'azure/gpt-prueba-mini': {
    litellm_provider: 'azure',
    mode: 'chat',
    input_cost_per_token: 1e-6,
    output_cost_per_token: 1e-6,
  },
  'dall-e-prueba': {
    litellm_provider: 'openai',
    mode: 'image_generation',
    input_cost_per_token: 1e-6,
  },
  'gemini-sin-prefijo': {
    litellm_provider: 'gemini',
    mode: 'chat',
    input_cost_per_token: 1e-6,
    output_cost_per_token: 1e-6,
  },
  'gpt-carisimo': {
    litellm_provider: 'openai',
    mode: 'chat',
    input_cost_per_token: 5,
    output_cost_per_token: 5,
  },
  'gpt con espacios': {
    litellm_provider: 'openai',
    mode: 'chat',
    input_cost_per_token: 1e-6,
    output_cost_per_token: 1e-6,
  },
  'gpt-sin-salida': { litellm_provider: 'openai', mode: 'chat', input_cost_per_token: 1e-6 },
  'gpt-negativo': {
    litellm_provider: 'openai',
    mode: 'chat',
    input_cost_per_token: -1e-6,
    output_cost_per_token: 1e-6,
  },
};

const texto = (f: FilaReferencia) => [
  f.proveedor,
  f.modelo,
  f.tipo,
  f.usdPorMTokIn.toString(),
  f.usdPorMTokOut.toString(),
  f.usdPorMTokCacheLectura?.toString() ?? null,
  f.usdPorMTokCacheEscritura?.toString() ?? null,
];

describe('filasDeLaLista', () => {
  it('guarda solo los modelos de conversación y embeddings de los tres proveedores, por millón', () => {
    expect(filasDeLaLista(LISTA).map(texto)).toEqual([
      ['OPENAI', 'gpt-prueba-mini', 'CHAT', '0.75', '4.5', '0.075', null],
      ['OPENAI', 'text-embedding-prueba', 'EMBEDDINGS', '0.02', '0', null, null],
      ['ANTHROPIC', 'claude-prueba-4', 'CHAT', '3', '15', '0.3', '3.75'],
      ['GOOGLE', 'gemini-prueba-flash', 'CHAT', '0.3', '2.5', null, null],
    ]);
  });

  it('rechaza lo que no es un objeto JSON', () => {
    expect(() => filasDeLaLista([])).toThrow();
    expect(() => filasDeLaLista(null)).toThrow();
    expect(() => filasDeLaLista('texto')).toThrow();
  });

  it('se detiene si un proveedor trae demasiados modelos', () => {
    const enorme = Object.fromEntries(
      Array.from({ length: 2_001 }, (_, i) => [
        `gpt-${i}`,
        {
          litellm_provider: 'openai',
          mode: 'chat',
          input_cost_per_token: 0,
          output_cost_per_token: 0,
        },
      ]),
    );
    expect(() => filasDeLaLista(enorme)).toThrow(/más de 2000/);
  });
});

/** Una respuesta con el cuerpo en varios pedazos. */
function respuesta(partes: string[], estado = 200): Response {
  const cuerpo = new ReadableStream<Uint8Array>({
    start(control) {
      for (const parte of partes) control.enqueue(new TextEncoder().encode(parte));
      control.close();
    },
  });
  return new Response(cuerpo, { status: estado });
}

describe('lectorLista', () => {
  it('pide sin seguir redirecciones y une los pedazos', async () => {
    const pedir = vi.fn<typeof fetch>(() => Promise.resolve(respuesta(['{"a":', '1}'])));
    expect(await lectorLista(pedir, 'https://ejemplo.test/lista.json')()).toEqual({ a: 1 });
    expect(pedir.mock.calls[0]?.[1]).toMatchObject({ method: 'GET', redirect: 'error' });
  });

  it('corta una lista más grande que el tope', async () => {
    const pedir = vi.fn<typeof fetch>(() =>
      Promise.resolve(respuesta(['{"a":', '"', 'x'.repeat(50), '"}'])),
    );
    await expect(lectorLista(pedir, 'https://ejemplo.test/lista.json', 20)()).rejects.toThrow(
      /tamaño/,
    );
  });

  it('falla con el estado, sin el cuerpo, si la respuesta no es buena', async () => {
    const pedir = vi.fn<typeof fetch>(() => Promise.resolve(respuesta(['secreto'], 503)));
    await expect(lectorLista(pedir, 'https://ejemplo.test/lista.json')()).rejects.toThrow(
      'La lista de precios respondió 503.',
    );
  });
});

/** Una BD falsa con lo que usa `guardarReferencia`. */
function bdFalsa(guardados: Record<string, number>) {
  const llamadas: string[] = [];
  const tabla = {
    count: vi.fn(({ where }: { where: { proveedor: string; leidoAt: { gte: Date } } }) => {
      // Solo cuenta los vigentes: los leídos en los últimos 7 días.
      llamadas.push(`contar desde ${where.leidoAt.gte.toISOString().slice(0, 10)}`);
      return Promise.resolve(guardados[where.proveedor] ?? 0);
    }),
    deleteMany: vi.fn(({ where }: { where: { proveedor: string } }) => {
      llamadas.push(`borrar ${where.proveedor}`);
      return Promise.resolve({ count: 0 });
    }),
    createMany: vi.fn(({ data }: { data: unknown[] }) => {
      llamadas.push(`crear ${data.length}`);
      return Promise.resolve({ count: data.length });
    }),
    upsert: vi.fn(({ where }: { where: { proveedor_modelo: { modelo: string } } }) => {
      llamadas.push(`actualizar ${where.proveedor_modelo.modelo}`);
      return Promise.resolve({});
    }),
  };
  const bd = {
    precioReferencia: tabla,
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn({ precioReferencia: tabla }),
  };
  return { bd: bd as unknown as Parameters<typeof guardarReferencia>[0], llamadas };
}

describe('guardarReferencia', () => {
  const filas = filasDeLaLista(LISTA);
  const ahora = new Date('2026-12-18T10:00:00Z');

  it('reemplaza lo de cada proveedor cuando llega una lista completa', async () => {
    const { bd, llamadas } = bdFalsa({ OPENAI: 3, ANTHROPIC: 1, GOOGLE: 0 });
    expect(await guardarReferencia(bd, filas, ahora)).toEqual([
      { proveedor: 'OPENAI', guardados: 2, sospechoso: false },
      { proveedor: 'ANTHROPIC', guardados: 1, sospechoso: false },
      { proveedor: 'GOOGLE', guardados: 1, sospechoso: false },
    ]);
    expect(llamadas).toEqual([
      'contar desde 2026-12-11',
      'borrar OPENAI',
      'crear 2',
      'contar desde 2026-12-11',
      'borrar ANTHROPIC',
      'crear 1',
      'contar desde 2026-12-11',
      'borrar GOOGLE',
      'crear 1',
    ]);
  });

  it('no borra nada si llegan muchos menos modelos que antes, ni si no llega ninguno', async () => {
    const { bd, llamadas } = bdFalsa({ OPENAI: 10, ANTHROPIC: 0, GOOGLE: 5 });
    const resultado = await guardarReferencia(
      bd,
      filas.filter((f) => f.proveedor === 'OPENAI'),
      ahora,
    );
    expect(resultado).toEqual([
      { proveedor: 'OPENAI', guardados: 2, sospechoso: true },
      { proveedor: 'ANTHROPIC', guardados: 0, sospechoso: false },
      { proveedor: 'GOOGLE', guardados: 0, sospechoso: true },
    ]);
    expect(llamadas.filter((l) => !l.startsWith('contar'))).toEqual([
      'actualizar gpt-prueba-mini',
      'actualizar text-embedding-prueba',
    ]);
  });
});
