import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4Content,
  LanguageModelV4StreamPart,
} from '@ai-sdk/provider';

/**
 * Un modelo de mentira que sigue un guion, sin red: para las pruebas de la API y del evaluador.
 * Responde igual por `doGenerate` y por `doStream`, y siempre gasta 10 tokens de entrada y 5 de
 * salida por llamada.
 */

export interface PasoGuion {
  texto?: string;
  llamadas?: { herramienta: string; entrada: unknown }[];
}

/** Lo que el guion ve de cada llamada. */
export interface LlamadaVista {
  /** Las instrucciones del sistema. */
  system: string;
  /** El texto del último mensaje del usuario. */
  ultimoUsuario: string;
  /** Los resultados de herramientas que ya recibió en este turno, en orden. */
  resultados: { herramienta: string; salida: unknown }[];
  opciones: LanguageModelV4CallOptions;
}

export type Guion = (llamada: LlamadaVista) => PasoGuion | Promise<PasoGuion>;

const USO_GUION = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};

function textoDe(partes: unknown): string {
  if (typeof partes === 'string') return partes;
  if (!Array.isArray(partes)) return '';
  return partes
    .map((p: { type?: string; text?: string }) => (p.type === 'text' ? (p.text ?? '') : ''))
    .join('');
}

function ver(opciones: LanguageModelV4CallOptions): LlamadaVista {
  const system = opciones.prompt
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n');
  const ultimoUsuario = textoDe(opciones.prompt.findLast((m) => m.role === 'user')?.content);
  // Solo los resultados posteriores al último mensaje del usuario: los del turno en curso.
  const desde = opciones.prompt.findLastIndex((m) => m.role === 'user');
  const resultados = opciones.prompt.slice(desde + 1).flatMap((m) =>
    m.role === 'tool'
      ? m.content.flatMap((p) =>
          p.type === 'tool-result'
            ? [
                {
                  herramienta: p.toolName,
                  salida:
                    p.output.type === 'json' || p.output.type === 'text'
                      ? (p.output.value as unknown)
                      : null,
                },
              ]
            : [],
        )
      : [],
  );
  return { system, ultimoUsuario, resultados, opciones };
}

let contador = 0;

function contenido(paso: PasoGuion): LanguageModelV4Content[] {
  const partes: LanguageModelV4Content[] = [];
  if (paso.texto) partes.push({ type: 'text', text: paso.texto });
  for (const llamada of paso.llamadas ?? []) {
    contador += 1;
    partes.push({
      type: 'tool-call',
      toolCallId: `guion-${contador}`,
      toolName: llamada.herramienta,
      input: JSON.stringify(llamada.entrada),
    });
  }
  return partes;
}

const fin = (paso: PasoGuion) => ({
  unified: paso.llamadas?.length ? ('tool-calls' as const) : ('stop' as const),
  raw: undefined,
});

/** Como el proveedor: con `toolChoice: none` el paso no trae llamadas (el AI SDK las rechaza). */
function respetarToolChoice(paso: PasoGuion, opciones: LanguageModelV4CallOptions): PasoGuion {
  if (opciones.toolChoice?.type !== 'none' || !paso.llamadas?.length) return paso;
  return { texto: paso.texto ?? '' };
}

export function crearModeloGuionado(guion: Guion, modelId = 'guion'): LanguageModelV4 {
  return {
    specificationVersion: 'v4',
    provider: 'guion',
    modelId,
    supportedUrls: {},
    doGenerate: async (opciones) => {
      opciones.abortSignal?.throwIfAborted();
      const paso = respetarToolChoice(await guion(ver(opciones)), opciones);
      return { content: contenido(paso), finishReason: fin(paso), usage: USO_GUION, warnings: [] };
    },
    doStream: async (opciones) => {
      opciones.abortSignal?.throwIfAborted();
      const paso = respetarToolChoice(await guion(ver(opciones)), opciones);
      const partes: LanguageModelV4StreamPart[] = [{ type: 'stream-start', warnings: [] }];
      for (const parte of contenido(paso)) {
        if (parte.type === 'text') {
          partes.push(
            { type: 'text-start', id: 't' },
            { type: 'text-delta', id: 't', delta: parte.text },
            { type: 'text-end', id: 't' },
          );
        } else if (parte.type === 'tool-call') {
          partes.push(parte);
        }
      }
      partes.push({ type: 'finish', finishReason: fin(paso), usage: USO_GUION });
      return {
        stream: new ReadableStream<LanguageModelV4StreamPart>({
          start(controlador) {
            for (const parte of partes) controlador.enqueue(parte);
            controlador.close();
          },
        }),
      };
    },
  };
}
