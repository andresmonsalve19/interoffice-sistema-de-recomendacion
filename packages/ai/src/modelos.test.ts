import { describe, expect, it, vi } from 'vitest';
import { ErrorListaModelos, listarModelos } from './modelos.js';

const json = (cuerpo: unknown, estado = 200) =>
  new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { 'content-type': 'application/json' },
  });

describe('listarModelos', () => {
  it('OpenAI: deja solo los de conversación, ordenados y sin repetir', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      json({
        data: [
          { id: 'gpt-5.4-mini' },
          { id: 'text-embedding-3-small' },
          { id: 'gpt-4o-mini-tts' },
          { id: 'dall-e-3' },
          { id: 'o4-mini' },
          { id: 'gpt-4.1' },
          { id: 'gpt-4.1' },
          { id: 'whisper-1' },
          { id: 'gpt-realtime' },
          { id: 'omni-moderation-latest' },
        ],
      }),
    );
    await expect(listarModelos('OPENAI', 'sk-prueba', { fetch })).resolves.toEqual([
      'gpt-4.1',
      'gpt-5.4-mini',
      'o4-mini',
    ]);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://api.openai.com/v1/models');
    expect(init?.redirect).toBe('error');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer sk-prueba');
  });

  it('Anthropic: la clave va en x-api-key', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(json({ data: [{ id: 'claude-sonnet-5-5' }, { id: 'claude-haiku-5-5' }] }));
    await expect(listarModelos('ANTHROPIC', 'clave', { fetch })).resolves.toEqual([
      'claude-haiku-5-5',
      'claude-sonnet-5-5',
    ]);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://api.anthropic.com/v1/models?limit=1000');
    expect(new Headers(init?.headers).get('x-api-key')).toBe('clave');
  });

  it('Google: solo los que generan contenido, sin el prefijo models/ y sin la clave en la URL', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      json({
        models: [
          { name: 'models/gemini-3-flash', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
        ],
      }),
    );
    await expect(listarModelos('GOOGLE', 'AIzaClave', { fetch })).resolves.toEqual([
      'gemini-3-flash',
    ]);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000');
    expect(new Headers(init?.headers).get('x-goog-api-key')).toBe('AIzaClave');
  });

  it('descarta nombres que el panel no aceptaría', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(json({ data: [{ id: 'gpt-../x' }, { id: 'gpt-ok' }, { id: 7 }] }));
    await expect(listarModelos('OPENAI', 'k', { fetch })).resolves.toEqual(['gpt-ok']);
  });

  it('una respuesta con error, una caída o un cuerpo raro lanzan ErrorListaModelos', async () => {
    const conError = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json({}, 401));
    await expect(listarModelos('OPENAI', 'k', { fetch: conError })).rejects.toBeInstanceOf(
      ErrorListaModelos,
    );
    const caido = vi.fn<typeof globalThis.fetch>().mockRejectedValue(new TypeError('red'));
    await expect(listarModelos('OPENAI', 'k', { fetch: caido })).rejects.toBeInstanceOf(
      ErrorListaModelos,
    );
    const raro = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response('<html>'));
    await expect(listarModelos('OPENAI', 'k', { fetch: raro })).rejects.toBeInstanceOf(
      ErrorListaModelos,
    );
  });
});
