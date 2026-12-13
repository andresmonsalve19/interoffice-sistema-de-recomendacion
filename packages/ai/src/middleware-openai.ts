import type {
  LanguageModelV4Content,
  LanguageModelV4Middleware,
  LanguageModelV4StreamPart,
  SharedV4ProviderMetadata,
} from '@ai-sdk/provider';

/**
 * Ajustes de toda llamada a OpenAI (API Responses), en la capa del modelo para que valgan igual
 * en el flujo al cliente, en el texto guardado y en el historial (ADR-018):
 *
 * - **Sin retención** (docs/03 §4): `store: false`. Por defecto OpenAI guarda cada respuesta y el
 *   SDK manda el historial como referencias a lo guardado. Con `store: false` el SDK pide el
 *   razonamiento cifrado para no perderlo entre pasos.
 * - **Una sola respuesta por paso:** los modelos con fases escriben un preámbulo (`commentary`) y
 *   la respuesta (`final_answer`). A veces la respuesta repite el preámbulo y a veces queda vacía
 *   y todo va en el preámbulo. Si la respuesta trae texto, el preámbulo se descarta; si no, se
 *   muestra. Por eso el preámbulo se retiene hasta saberlo.
 */
export const middlewareOpenAI: LanguageModelV4Middleware = {
  specificationVersion: 'v4',

  transformParams: ({ params }) => {
    const openai = params.providerOptions?.['openai'] ?? {};
    return Promise.resolve({
      ...params,
      providerOptions: { ...params.providerOptions, openai: { ...openai, store: false } },
    });
  },

  wrapGenerate: async ({ doGenerate }) => {
    const resultado = await doGenerate();
    return { ...resultado, content: sinPreambuloRepetido(resultado.content) };
  },

  wrapStream: async ({ doStream }) => {
    const resultado = await doStream();
    return { ...resultado, stream: resultado.stream.pipeThrough(filtroDePreambulo()) };
  },
};

function esPreambulo(metadata: SharedV4ProviderMetadata | undefined): boolean {
  return metadata?.['openai']?.['phase'] === 'commentary';
}

/** Quita los preámbulos si alguna otra parte de texto trae contenido. */
export function sinPreambuloRepetido(
  contenido: LanguageModelV4Content[],
): LanguageModelV4Content[] {
  const conRespuesta = contenido.some(
    (p) => p.type === 'text' && !esPreambulo(p.providerMetadata) && p.text.trim() !== '',
  );
  if (!conRespuesta) return contenido;
  return contenido.filter((p) => p.type !== 'text' || !esPreambulo(p.providerMetadata));
}

/** Lo mismo sobre el flujo: retiene los preámbulos hasta saber si la respuesta trae texto. */
export function filtroDePreambulo(): TransformStream<
  LanguageModelV4StreamPart,
  LanguageModelV4StreamPart
> {
  const preambulos = new Set<string>();
  let retenidas: LanguageModelV4StreamPart[] = [];
  let conRespuesta = false;

  const soltar = (controlador: TransformStreamDefaultController<LanguageModelV4StreamPart>) => {
    for (const parte of retenidas) controlador.enqueue(parte);
    retenidas = [];
  };

  return new TransformStream({
    transform(parte, controlador) {
      switch (parte.type) {
        case 'text-start':
          if (esPreambulo(parte.providerMetadata)) {
            preambulos.add(parte.id);
            if (!conRespuesta) retenidas.push(parte);
            return;
          }
          controlador.enqueue(parte);
          return;
        case 'text-delta':
        case 'text-end':
          if (preambulos.has(parte.id)) {
            if (!conRespuesta) retenidas.push(parte);
            return;
          }
          if (parte.type === 'text-delta' && parte.delta.trim() !== '' && !conRespuesta) {
            // La respuesta trae texto: el preámbulo sobra.
            conRespuesta = true;
            retenidas = [];
          }
          controlador.enqueue(parte);
          return;
        case 'stream-start':
        case 'response-metadata':
        case 'reasoning-start':
        case 'reasoning-delta':
        case 'reasoning-end':
        case 'raw':
          controlador.enqueue(parte);
          return;
        default:
          // Una herramienta, el final o un error: el preámbulo retenido sale antes.
          soltar(controlador);
          controlador.enqueue(parte);
      }
    },
    flush(controlador) {
      soltar(controlador);
    },
  });
}
