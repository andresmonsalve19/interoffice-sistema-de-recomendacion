/**
 * Lectura del flujo del chat (`POST /api/cliente/chat`, ADR-018 y ADR-022): eventos SSE con los
 * trozos de un mensaje de UI del AI SDK. Se lee aquí, sin el paquete `ai`, para no cargar la web
 * con lo que no usa: solo texto, herramientas (con lo visible que la API deja pasar), pasos,
 * fin y errores. Lo que no se conoce se ignora.
 */

import { MAX_IDS_TARJETAS } from '@interoffice/shared';

export interface ParteTexto {
  tipo: 'texto';
  id: string;
  texto: string;
  /** Nota del guardián de la salida (ADR-019): reemplaza o aclara la respuesta. */
  guardian: boolean;
  abierta: boolean;
}

export interface ParteHerramienta {
  tipo: 'herramienta';
  id: string;
  nombre: string;
  /** Solo los campos visibles que la API deja pasar (`CAMPOS_VISIBLES`). */
  entrada: unknown;
  salida: unknown;
  estado: 'preparando' | 'ejecutando' | 'lista' | 'error';
}

export type Parte = ParteTexto | ParteHerramienta;

export interface Respuesta {
  conversacionId: string | null;
  /** El id con que la API guarda esta respuesta, para calificarla (6.4). */
  mensajeId: string | null;
  partes: Parte[];
  /** Dónde empieza el paso en curso: `reset-step` quita lo agregado desde ahí. */
  inicioPaso: number;
  fin: 'abierta' | 'terminada' | 'detenida' | 'error';
  error: string | null;
}

export const RESPUESTA_VACIA: Respuesta = {
  conversacionId: null,
  mensajeId: null,
  partes: [],
  inicioPaso: 0,
  fin: 'abierta',
  error: null,
};

/** Si el chat falla a mitad, sin el mensaje de la API. */
export const MENSAJE_FALLA_FLUJO =
  'El asesor no pudo terminar la respuesta. Intente de nuevo en un momento.';

type Trozo = Record<string, unknown>;

const texto = (valor: unknown): string | null => (typeof valor === 'string' ? valor : null);

function conParte(
  respuesta: Respuesta,
  id: string,
  tipo: Parte['tipo'],
  cambio: (parte: Parte) => Parte,
): Respuesta {
  // La última con ese id: los ids de texto pueden repetirse entre pasos.
  for (let i = respuesta.partes.length - 1; i >= 0; i--) {
    const parte = respuesta.partes[i];
    if (parte && parte.id === id && parte.tipo === tipo) {
      const partes = respuesta.partes.slice();
      partes[i] = cambio(parte);
      return { ...respuesta, partes };
    }
  }
  return respuesta;
}

const agregar = (respuesta: Respuesta, parte: Parte): Respuesta => ({
  ...respuesta,
  partes: [...respuesta.partes, parte],
});

/** Aplica un trozo del flujo. Pura: devuelve una respuesta nueva o la misma si no cambia. */
export function aplicarTrozo(respuesta: Respuesta, trozo: unknown): Respuesta {
  if (typeof trozo !== 'object' || trozo === null) return respuesta;
  const t = trozo as Trozo;
  const id = texto(t['id']);
  const llamada = texto(t['toolCallId']);
  switch (t['type']) {
    case 'start':
    case 'message-metadata': {
      const metadatos = t['messageMetadata'];
      if (typeof metadatos !== 'object' || metadatos === null) return respuesta;
      const conversacion = texto((metadatos as Trozo)['conversacionId']);
      const mensaje = texto((metadatos as Trozo)['mensajeId']);
      if (!conversacion && !mensaje) return respuesta;
      return {
        ...respuesta,
        ...(conversacion ? { conversacionId: conversacion } : {}),
        ...(mensaje ? { mensajeId: mensaje } : {}),
      };
    }
    case 'start-step':
      return { ...respuesta, inicioPaso: respuesta.partes.length };
    case 'reset-step':
      return { ...respuesta, partes: respuesta.partes.slice(0, respuesta.inicioPaso) };
    case 'text-start':
      if (!id) return respuesta;
      return agregar(respuesta, {
        tipo: 'texto',
        id,
        texto: '',
        guardian: id === 'guardian',
        abierta: true,
      });
    case 'text-delta': {
      const delta = texto(t['delta']);
      if (!id || !delta) return respuesta;
      return conParte(respuesta, id, 'texto', (p) =>
        p.tipo === 'texto' && p.abierta ? { ...p, texto: p.texto + delta } : p,
      );
    }
    case 'text-end':
      if (!id) return respuesta;
      return conParte(respuesta, id, 'texto', (p) =>
        p.tipo === 'texto' ? { ...p, abierta: false } : p,
      );
    case 'tool-input-start': {
      const nombre = texto(t['toolName']);
      if (!llamada || !nombre) return respuesta;
      return agregar(respuesta, {
        tipo: 'herramienta',
        id: llamada,
        nombre,
        entrada: undefined,
        salida: undefined,
        estado: 'preparando',
      });
    }
    case 'tool-input-available': {
      const nombre = texto(t['toolName']);
      if (!llamada || !nombre) return respuesta;
      const existe = respuesta.partes.some((p) => p.tipo === 'herramienta' && p.id === llamada);
      if (!existe) {
        return agregar(respuesta, {
          tipo: 'herramienta',
          id: llamada,
          nombre,
          entrada: t['input'],
          salida: undefined,
          estado: 'ejecutando',
        });
      }
      return conParte(respuesta, llamada, 'herramienta', (p) => ({
        ...p,
        entrada: t['input'],
        estado: 'ejecutando',
      }));
    }
    case 'tool-output-available':
      if (!llamada) return respuesta;
      return conParte(respuesta, llamada, 'herramienta', (p) => ({
        ...p,
        salida: t['output'],
        estado: 'lista',
      }));
    case 'tool-input-error':
    case 'tool-output-error':
      if (!llamada) return respuesta;
      return conParte(respuesta, llamada, 'herramienta', (p) => ({ ...p, estado: 'error' }));
    case 'finish':
      return { ...respuesta, fin: respuesta.fin === 'abierta' ? 'terminada' : respuesta.fin };
    case 'abort':
      return { ...respuesta, fin: 'detenida' };
    case 'error':
      return { ...respuesta, fin: 'error', error: texto(t['errorText']) ?? MENSAJE_FALLA_FLUJO };
    default:
      return respuesta;
  }
}

/** Un uuid como los de la API (con sus guiones en su lugar). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Los productos y paquetes que el asesor recomendó en la respuesta: los ids con los que pidió
 * `precio_para_cliente` (el prompt se lo exige para mostrar la tarjeta), en orden y sin repetir.
 */
export function idsRecomendados(partes: readonly Parte[]): string[] {
  const ids = new Set<string>();
  for (const parte of partes) {
    if (parte.tipo !== 'herramienta' || parte.nombre !== 'precio_para_cliente') continue;
    if (parte.estado === 'error') continue;
    const entrada = parte.entrada;
    if (typeof entrada !== 'object' || entrada === null) continue;
    const lista = (entrada as Trozo)['ids'];
    if (!Array.isArray(lista)) continue;
    for (const id of lista) {
      if (typeof id === 'string' && UUID.test(id)) ids.add(id.toLowerCase());
    }
  }
  return [...ids].slice(0, MAX_IDS_TARJETAS);
}

const ACTIVIDADES: Record<string, string> = {
  buscar_productos: 'Buscando en el catálogo…',
  obtener_producto: 'Revisando la ficha del producto…',
  precio_para_cliente: 'Consultando su lista de precios…',
  disponibilidad: 'Revisando la disponibilidad…',
  compatibilidad_partes: 'Revisando la compatibilidad…',
  politicas: 'Consultando las condiciones comerciales…',
  consultar_repuestos: 'Buscando repuestos…',
  agregar_a_cotizacion: 'Preparando la cotización…',
  armar_cotizacion: 'Preparando la cotización…',
};

/** Qué hace el asesor ahora, para mostrarlo mientras responde. */
export function actividad(respuesta: Respuesta): string | null {
  if (respuesta.fin !== 'abierta') return null;
  const ultima = respuesta.partes.at(-1);
  if (ultima?.tipo === 'herramienta' && ultima.estado !== 'lista' && ultima.estado !== 'error') {
    return ACTIVIDADES[ultima.nombre] ?? 'Consultando…';
  }
  if (ultima?.tipo === 'texto' && ultima.abierta) return null;
  return 'Pensando…';
}

/** El texto que se muestra de una respuesta: sus partes de texto, sin vacías. */
export function textos(partes: readonly Parte[]): ParteTexto[] {
  return partes.filter((p): p is ParteTexto => p.tipo === 'texto' && p.texto.trim() !== '');
}

/**
 * Lee un cuerpo SSE y entrega cada evento `data:` ya convertido de JSON. Se salta los
 * comentarios (`:` de los latidos), termina en `[DONE]` y descarta lo que no es JSON. Si no
 * llega nada en `esperaMs` (la API late cada 15 s), corta con `sin_conexion`.
 */
export async function* leerEventos(
  cuerpo: ReadableStream<Uint8Array>,
  esperaMs: number,
): AsyncGenerator<unknown> {
  const lector = cuerpo.getReader();
  const decodificador = new TextDecoder();
  let pendiente = '';
  try {
    for (;;) {
      let reloj: ReturnType<typeof setTimeout> | undefined;
      const silencio = new Promise<never>((_, rechazar) => {
        reloj = setTimeout(() => rechazar(new SilencioDelFlujo()), esperaMs);
      });
      let leido: ReadableStreamReadResult<Uint8Array>;
      try {
        leido = await Promise.race([lector.read(), silencio]);
      } finally {
        clearTimeout(reloj);
      }
      // Al cerrar, lo que quedó sin línea vacía final también es un evento.
      if (leido.done) pendiente += `${decodificador.decode()}\n\n`;
      else pendiente += decodificador.decode(leido.value, { stream: true });
      // Un evento termina en una línea vacía; se aceptan \n y \r\n.
      const eventos = pendiente.split(/\r?\n\r?\n/);
      pendiente = eventos.pop() ?? '';
      for (const evento of eventos) {
        const datos = evento
          .split(/\r?\n/)
          .filter((linea) => linea.startsWith('data:'))
          .map((linea) => linea.slice(5).replace(/^ /, ''))
          .join('\n');
        if (!datos) continue;
        if (datos === '[DONE]') return;
        try {
          yield JSON.parse(datos) as unknown;
        } catch {
          // Un evento roto no tumba la respuesta.
        }
      }
      if (leido.done) break;
    }
  } finally {
    lector.cancel().catch(() => undefined);
  }
}

/** El flujo se quedó callado más de lo que tardan los latidos de la API. */
export class SilencioDelFlujo extends Error {
  constructor() {
    super('El servidor dejó de responder.');
    this.name = 'SilencioDelFlujo';
  }
}
