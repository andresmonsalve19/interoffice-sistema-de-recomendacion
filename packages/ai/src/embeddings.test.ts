import { describe, expect, it, vi } from 'vitest';
import {
  crearGeneradorOpenAI,
  ErrorDeEmbeddings,
  MODELO_EMBEDDINGS,
  NOMBRE_MODELO_EMBEDDINGS,
  revisarVector,
} from './embeddings.js';

const CLAVE = 'sk-prueba-no-real';
const vector = (semilla: number, dimensiones: number = MODELO_EMBEDDINGS.dimensiones) =>
  Array.from({ length: dimensiones }, (_, i) => ((semilla + i) % 7) / 10);

/** Responde como la API de embeddings de OpenAI y guarda lo que recibió. */
function openaiFalso(respuesta: (cuerpo: { input: string[] }) => Response) {
  const llamadas: {
    url: string;
    headers: Headers;
    redirect?: RequestInit['redirect'];
    cuerpo: { input: string[]; model: string };
  }[] = [];
  const fetch = vi.fn((url: string | URL | Request, init?: RequestInit) => {
    const cuerpo = JSON.parse(init?.body as string) as { input: string[]; model: string };
    llamadas.push({
      url: url instanceof Request ? url.url : url.toString(),
      headers: new Headers(init?.headers),
      ...(init?.redirect ? { redirect: init.redirect } : {}),
      cuerpo,
    });
    return Promise.resolve(respuesta(cuerpo));
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, llamadas };
}

const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } });

const exito = (dimensiones?: number) => (cuerpo: { input: string[] }) =>
  json({
    object: 'list',
    data: cuerpo.input.map((_, i) => ({
      object: 'embedding',
      index: i,
      embedding: vector(i, dimensiones),
    })),
    model: MODELO_EMBEDDINGS.id,
    usage: { prompt_tokens: 10, total_tokens: 10 },
  });

describe('crearGeneradorOpenAI', () => {
  it('pide text-embedding-3-small y devuelve un vector por texto, en orden', async () => {
    const { fetch, llamadas } = openaiFalso(exito());
    const generador = crearGeneradorOpenAI({ clave: CLAVE, fetch });
    expect(generador.modelo).toBe('openai:text-embedding-3-small');
    expect(NOMBRE_MODELO_EMBEDDINGS).toBe(generador.modelo);
    expect(generador.dimensiones).toBe(1536);

    const vectores = await generador.generar(['silla cajero', 'aro descansapies']);
    expect(vectores).toEqual([vector(0), vector(1)]);
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]?.url).toMatch(/\/embeddings$/);
    expect(llamadas[0]?.cuerpo.model).toBe('text-embedding-3-small');
    expect(llamadas[0]?.redirect).toBe('error');
    expect(llamadas[0]?.cuerpo.input).toEqual(['silla cajero', 'aro descansapies']);
    expect(llamadas[0]?.headers.get('authorization')).toBe(`Bearer ${CLAVE}`);
  });

  it('avisa los tokens que cobró OpenAI, y nada si falla', async () => {
    const medidos: number[] = [];
    const { fetch } = openaiFalso(exito());
    const generador = crearGeneradorOpenAI({
      clave: CLAVE,
      fetch,
      alMedir: (t) => medidos.push(t),
    });
    await generador.generar(['silla cajero']);
    expect(medidos).toEqual([10]);

    const caido = openaiFalso(() => json({ error: { message: 'caído' } }, 500));
    const fallido = crearGeneradorOpenAI({
      clave: CLAVE,
      fetch: caido.fetch,
      maxReintentos: 0,
      alMedir: (t) => medidos.push(t),
    });
    await expect(fallido.generar(['silla'])).rejects.toBeInstanceOf(ErrorDeEmbeddings);
    expect(medidos).toEqual([10]);
  });

  it('ignora OPENAI_BASE_URL del entorno: la clave solo va a api.openai.com', async () => {
    vi.stubEnv('OPENAI_BASE_URL', 'https://proxy.ejemplo.com/v1');
    try {
      const { fetch, llamadas } = openaiFalso(exito());
      await crearGeneradorOpenAI({ clave: CLAVE, fetch }).generar(['silla']);
      expect(llamadas[0]?.url).toBe('https://api.openai.com/v1/embeddings');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('sin textos no llama a OpenAI', async () => {
    const { fetch, llamadas } = openaiFalso(exito());
    expect(await crearGeneradorOpenAI({ clave: CLAVE, fetch }).generar([])).toEqual([]);
    expect(llamadas).toHaveLength(0);
  });

  it('rechaza una clave vacía y textos vacíos o muy largos antes de llamar', async () => {
    expect(() => crearGeneradorOpenAI({ clave: '  ' })).toThrow(ErrorDeEmbeddings);
    const { fetch, llamadas } = openaiFalso(exito());
    const generador = crearGeneradorOpenAI({ clave: CLAVE, fetch });
    await expect(generador.generar(['bien', ' '])).rejects.toThrow(/vacío/);
    await expect(generador.generar(['x'.repeat(8_001)])).rejects.toThrow(/muy largo/);
    expect(llamadas).toHaveLength(0);
  });

  it('rechaza vectores de otras dimensiones', async () => {
    const { fetch } = openaiFalso(exito(768));
    await expect(crearGeneradorOpenAI({ clave: CLAVE, fetch }).generar(['a'])).rejects.toThrow(
      /768 dimensiones y se esperaban 1536/,
    );
  });

  it('un error de OpenAI no lleva la clave, los textos ni la respuesta', async () => {
    const { fetch } = openaiFalso(() =>
      json({ error: { message: `Incorrect API key provided: ${CLAVE}` } }, 401),
    );
    const error = await crearGeneradorOpenAI({ clave: CLAVE, fetch })
      .generar(['texto del catálogo'])
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ErrorDeEmbeddings);
    expect(error).toMatchObject({ estadoHttp: 401, message: 'OpenAI no devolvió los embeddings.' });
    const todo = JSON.stringify(error, Object.getOwnPropertyNames(error));
    expect(todo).not.toContain(CLAVE);
    expect(todo).not.toContain('texto del catálogo');
    expect((error as Error).cause).toBeUndefined();
  });
});

describe('revisarVector', () => {
  it('exige las dimensiones y números finitos', () => {
    expect(() => revisarVector([0.1, 0.2], 2)).not.toThrow();
    expect(() => revisarVector([0.1], 2)).toThrow(/1 dimensiones/);
    expect(() => revisarVector([0.1, Number.NaN], 2)).toThrow(/finitos/);
    expect(() => revisarVector([0.1, Infinity], 2)).toThrow(/finitos/);
  });
});
