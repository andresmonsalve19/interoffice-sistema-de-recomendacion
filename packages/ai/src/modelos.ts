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
  /** El proveedor rechazó la clave (401 o 403): el panel lo dice aparte. */
  readonly claveRechazada: boolean;
  constructor(mensaje: string, claveRechazada = false) {
    super(mensaje);
    this.claveRechazada = claveRechazada;
  }
}

/** Modelos de Google que generan contenido pero no sirven a un agente (sin herramientas). */
const GOOGLE_NO_AGENTE = /(gemma|image|embedding|tts|audio|live|aqa|learnlm)/;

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
    throw new ErrorListaModelos(
      `El proveedor respondió ${respuesta.status}.`,
      respuesta.status === 401 || respuesta.status === 403,
    );
  }
  const texto = await leerConTope(respuesta);
  let cuerpo: unknown;
  try {
    cuerpo = JSON.parse(texto);
  } catch {
    throw new ErrorListaModelos('La lista no es JSON.');
  }
  const nombres = extraer(proveedor, cuerpo).filter((nombre) => esModeloValido(proveedor, nombre));
  return [...new Set(nombres)].sort((a, b) => a.localeCompare(b, 'en')).slice(0, MAXIMO_MODELOS);
}

/**
 * Lee el cuerpo sin pasar de `MAXIMO_BYTES`: corta apenas lo supera, sin acumular el resto.
 * Un corte o la espera vencida mientras se lee también salen como `ErrorListaModelos`.
 */
async function leerConTope(respuesta: Response): Promise<string> {
  const declarado = Number(respuesta.headers.get('content-length'));
  if (Number.isFinite(declarado) && declarado > MAXIMO_BYTES) {
    await respuesta.body?.cancel().catch(() => undefined);
    throw new ErrorListaModelos('La lista es demasiado grande.');
  }
  if (!respuesta.body) return '';
  const lector: ReadableStreamDefaultReader<Uint8Array> = respuesta.body.getReader();
  const decodificador = new TextDecoder();
  let texto = '';
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await lector.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAXIMO_BYTES) {
        await lector.cancel().catch(() => undefined);
        throw new ErrorListaModelos('La lista es demasiado grande.');
      }
      texto += decodificador.decode(value, { stream: true });
    }
  } catch (error) {
    if (error instanceof ErrorListaModelos) throw error;
    throw new ErrorListaModelos('El proveedor no respondió.');
  }
  return texto + decodificador.decode();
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
      const nombre = modelo['name'].replace(/^models\//, '');
      return GOOGLE_NO_AGENTE.test(nombre) ? [] : [nombre];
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
