import type { LanguageModelV4Content, LanguageModelV4StreamPart } from '@ai-sdk/provider';
import { describe, expect, it } from 'vitest';
import { filtroDePreambulo, middlewareOpenAI, sinPreambuloRepetido } from './middleware-openai.js';

const fase = (phase: 'commentary' | 'final_answer') => ({ openai: { phase } });

function texto(id: string, contenido: string, phase: 'commentary' | 'final_answer') {
  return [
    { type: 'text-start', id, providerMetadata: fase(phase) },
    { type: 'text-delta', id, delta: contenido },
    { type: 'text-end', id, providerMetadata: fase(phase) },
  ] as LanguageModelV4StreamPart[];
}

const FIN = {
  type: 'finish',
  finishReason: { unified: 'stop', raw: 'stop' },
  usage: {},
} as unknown as LanguageModelV4StreamPart;

async function filtrar(partes: LanguageModelV4StreamPart[]): Promise<LanguageModelV4StreamPart[]> {
  const salida: LanguageModelV4StreamPart[] = [];
  const flujo = new ReadableStream<LanguageModelV4StreamPart>({
    start(c) {
      for (const p of partes) c.enqueue(p);
      c.close();
    },
  }).pipeThrough(filtroDePreambulo());
  for await (const p of flujo) salida.push(p);
  return salida;
}

const textoDe = (partes: LanguageModelV4StreamPart[]) =>
  partes.map((p) => (p.type === 'text-delta' ? p.delta : '')).join('');

describe('filtroDePreambulo', () => {
  it('descarta el preámbulo cuando la respuesta trae texto', async () => {
    const salida = await filtrar([
      ...texto('a', '¿Para cuántas personas?', 'commentary'),
      ...texto('b', '¿Para cuántas personas?', 'final_answer'),
      FIN,
    ]);
    expect(textoDe(salida)).toBe('¿Para cuántas personas?');
    expect(salida.some((p) => 'id' in p && p.id === 'a')).toBe(false);
    expect(salida.at(-1)).toBe(FIN);
  });

  it('muestra el preámbulo cuando la respuesta queda vacía', async () => {
    const salida = await filtrar([
      ...texto('a', '¿Para qué espacio es?', 'commentary'),
      ...texto('b', '', 'final_answer'),
      FIN,
    ]);
    expect(textoDe(salida)).toBe('¿Para qué espacio es?');
    expect(salida.at(-1)).toBe(FIN);
  });

  it('suelta el preámbulo antes de una herramienta', async () => {
    const llamada = {
      type: 'tool-call',
      toolCallId: 'l1',
      toolName: 'buscar_productos',
      input: '{}',
    } as LanguageModelV4StreamPart;
    const salida = await filtrar([...texto('a', 'Busco opciones.', 'commentary'), llamada, FIN]);
    expect(textoDe(salida)).toBe('Busco opciones.');
    expect(salida.indexOf(llamada)).toBe(3);
  });

  it('deja pasar el texto sin fase', async () => {
    const salida = await filtrar([
      { type: 'text-start', id: 'x' },
      { type: 'text-delta', id: 'x', delta: 'Hola' },
      { type: 'text-end', id: 'x' },
      FIN,
    ]);
    expect(textoDe(salida)).toBe('Hola');
  });
});

describe('sinPreambuloRepetido', () => {
  const parte = (text: string, phase?: 'commentary' | 'final_answer') =>
    ({
      type: 'text',
      text,
      ...(phase ? { providerMetadata: fase(phase) } : {}),
    }) as LanguageModelV4Content;

  it('quita el preámbulo si la respuesta trae texto', () => {
    const contenido = [parte('uno', 'commentary'), parte('dos', 'final_answer')];
    expect(sinPreambuloRepetido(contenido)).toEqual([contenido[1]]);
  });

  it('deja el preámbulo si la respuesta está vacía', () => {
    const contenido = [parte('uno', 'commentary'), parte('  ', 'final_answer')];
    expect(sinPreambuloRepetido(contenido)).toEqual(contenido);
  });
});

describe('middlewareOpenAI.transformParams', () => {
  it('apaga la retención sin perder las demás opciones', async () => {
    const params = await middlewareOpenAI.transformParams!({
      type: 'stream',
      params: {
        prompt: [],
        providerOptions: { openai: { store: true, user: 'x' }, otro: { a: 1 } },
      },
      model: {} as never,
    });
    expect(params.providerOptions).toEqual({
      openai: { store: false, user: 'x' },
      otro: { a: 1 },
    });
  });
});
