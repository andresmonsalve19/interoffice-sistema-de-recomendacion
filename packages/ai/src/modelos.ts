import {
  esModeloValido,
  type ProveedorIA,
  sinRedirecciones,
  URL_PROVEEDOR,
} from './proveedores.js';

/** Tiempo máximo para que el proveedor dé su lista de modelos. */
export const ESPERA_LISTA_MODELOS_MS = 10_000;
/** Tope de modelos que se muestran: la lista de un proveedor no debe llenar el panel. */
export const MAXIMO_MODELOS = 300;
/** Tope del cuerpo de la respuesta: una lista normal pesa unos pocos KiB. */
const MAXIMO_BYTES = 2_000_000;

/**
 * Modelos de OpenAI que no sirven para conversar (audio, imágenes, embeddings, moderación…).
 * El panel solo los ofrece para los agentes, que conversan y llaman herramientas.
 */
const OPENAI_NO_CHAT =
  /(embedding|tts|whisper|dall-e|image|audio|realtime|transcribe|moderation|search|instruct|codex|computer-use|sora|davinci|babbage)/;
const OPENAI_CHAT = /^(gpt-|o\d|chatgpt-)/;

/** Error al pedir la lista: el panel la reemplaza por el campo de texto. */
export class ErrorListaModelos extends Error {
  override readonly name = 'ErrorListaModelos';
}

/**
 * Pide al proveedor los modelos que la clave puede usar y deja solo los de conversación, en
 * orden alfabético y con nombres que el panel aceptaría al guardar (`esModeloValido`). La clave
 * va en una cabecera, nunca en la URL, y la llamada no sigue redirecciones (docs/03 §41).
 */
export async function listarModelos(
  proveedor: ProveedorIA,
  clave: string,
  opciones: { fetch?: typeof globalThis.fetch; senal?: AbortSignal } = {},
): Promise<string[]> {
  const pedir = sinRedirecciones(opciones.fetch);
  const senal = AbortSignal.any([
    AbortSignal.timeout(ESPERA_LISTA_MODELOS_MS),
    ...(opciones.senal ? [opciones.senal] : []),
  ]);
  const { url, cabeceras } = solicitud(proveedor, clave);
  let respuesta: Response;
  try {
    respuesta = await pedir(url, { headers: cabeceras, signal: senal });
  } catch {
    throw new ErrorListaModelos('El proveedor no respondió.');
  }
  if (!respuesta.ok) {
    await respuesta.body?.cancel().catch(() => undefined);
    throw new ErrorListaModelos(`El proveedor respondió ${respuesta.status}.`);
  }
  const texto = await respuesta.text();
  if (texto.length > MAXIMO_BYTES) throw new ErrorListaModelos('La lista es demasiado grande.');
  let cuerpo: unknown;
  try {
    cuerpo = JSON.parse(texto);
  } catch {
    throw new ErrorListaModelos('La lista no es JSON.');
  }
  const nombres = extraer(proveedor, cuerpo).filter((nombre) => esModeloValido(proveedor, nombre));
  return [...new Set(nombres)].sort((a, b) => a.localeCompare(b, 'en')).slice(0, MAXIMO_MODELOS);
}

function solicitud(proveedor: ProveedorIA, clave: string) {
  switch (proveedor) {
    case 'OPENAI':
      return {
        url: `${URL_PROVEEDOR.OPENAI}/models`,
        cabeceras: { authorization: `Bearer ${clave}` },
      };
    case 'ANTHROPIC':
      return {
        url: `${URL_PROVEEDOR.ANTHROPIC}/models?limit=1000`,
        cabeceras: { 'x-api-key': clave, 'anthropic-version': '2023-06-01' },
      };
    case 'GOOGLE':
      return {
        url: `${URL_PROVEEDOR.GOOGLE}/models?pageSize=1000`,
        cabeceras: { 'x-goog-api-key': clave },
      };
    default:
      throw new TypeError('Proveedor de IA desconocido.');
  }
}

const esObjeto = (valor: unknown): valor is Record<string, unknown> =>
  typeof valor === 'object' && valor !== null;

function extraer(proveedor: ProveedorIA, cuerpo: unknown): string[] {
  if (!esObjeto(cuerpo)) return [];
  if (proveedor === 'GOOGLE') {
    const modelos = Array.isArray(cuerpo['models']) ? cuerpo['models'] : [];
    return modelos.flatMap((modelo) => {
      if (!esObjeto(modelo) || typeof modelo['name'] !== 'string') return [];
      const metodos = modelo['supportedGenerationMethods'];
      if (!Array.isArray(metodos) || !metodos.includes('generateContent')) return [];
      // El panel guarda el nombre sin `models/` (también lo acepta con él).
      return [modelo['name'].replace(/^models\//, '')];
    });
  }
  const datos = Array.isArray(cuerpo['data']) ? cuerpo['data'] : [];
  const nombres = datos.flatMap((modelo) =>
    esObjeto(modelo) && typeof modelo['id'] === 'string' ? [modelo['id']] : [],
  );
  if (proveedor === 'OPENAI') {
    return nombres.filter((nombre) => OPENAI_CHAT.test(nombre) && !OPENAI_NO_CHAT.test(nombre));
  }
  return nombres;
}
