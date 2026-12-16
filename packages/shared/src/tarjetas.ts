/**
 * Qué productos se muestran como tarjetas en una respuesta del asesor (ADR-022, B93). Lo usan la
 * web, con el flujo en vivo, y la API, al reabrir una conversación guardada: así las dos muestran
 * las mismas tarjetas. Solo devuelve ids; el precio lo pone siempre la API con la lista de la
 * sesión (CLAUDE.md regla 4).
 */
import { MAX_IDS_TARJETAS } from './asesor.js';

/** Una llamada del asesor a una herramienta, como la ven la web o lo guardado. */
export interface LlamadaVista {
  herramienta: string;
  /** La entrada (en la web, solo los campos que deja pasar la API). */
  entrada: unknown;
  /** La salida, o `undefined` si no llegó. */
  salida: unknown;
  /** La herramienta falló: no aporta productos. */
  fallida?: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Las herramientas cuyos resultados traen productos con su id y su referencia. */
const CON_PRODUCTOS = new Set(['buscar_productos', 'obtener_producto', 'consultar_repuestos']);

type Objeto = Record<string, unknown>;
const esObjeto = (valor: unknown): valor is Objeto => typeof valor === 'object' && valor !== null;

/**
 * Si el texto nombra la referencia como palabra completa: "PL-MS" no nombra al "MS". Un guion,
 * un punto o una barra entre letras o números une la palabra; al final de una frase, no. Devuelve
 * dónde la nombra por primera vez, o -1.
 */
export function posicionDeReferencia(texto: string, referencia: string): number {
  const ref = referencia.trim().toLocaleUpperCase('es-CO');
  if (ref === '') return -1;
  const escapada = ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const antes = '(?<![A-Z0-9]|[A-Z0-9][-./_])';
  const despues = '(?![A-Z0-9]|[-./_][A-Z0-9])';
  return texto.toLocaleUpperCase('es-CO').search(new RegExp(`${antes}${escapada}${despues}`, 'u'));
}

/** Los productos `{ id, referencia }` de la salida de una herramienta. */
function productosDe(salida: unknown): { id: string; referencia: string }[] {
  if (!esObjeto(salida)) return [];
  const encontrados: { id: string; referencia: string }[] = [];
  const agregar = (valor: unknown) => {
    if (!esObjeto(valor)) return;
    const { id, referencia } = valor;
    if (typeof id === 'string' && UUID.test(id) && typeof referencia === 'string') {
      encontrados.push({ id: id.toLowerCase(), referencia });
    }
  };
  agregar(salida);
  agregar(salida['exacto']);
  // Sin las variantes de una ficha: son otras combinaciones, no lo que se buscó.
  for (const clave of ['productos', 'partes'] as const) {
    const lista = salida[clave];
    if (Array.isArray(lista)) lista.forEach(agregar);
  }
  return encontrados;
}

/**
 * Los ids de las tarjetas de una respuesta, en orden y sin repetir:
 * 1. Los que el asesor pasó a `precio_para_cliente` (lo que pide su prompt).
 * 2. Si no llamó esa herramienta, los productos que devolvieron sus búsquedas y que su texto
 *    nombra por la referencia fuera de una pregunta, en el orden en que los nombra. Así el cliente ve las tarjetas
 *    aunque el modelo olvide pedir el precio: el precio lo pone la API igual.
 */
export function idsParaTarjetas(llamadas: readonly LlamadaVista[], texto: string): string[] {
  const deprecio = new Set<string>();
  for (const llamada of llamadas) {
    if (llamada.fallida || llamada.herramienta !== 'precio_para_cliente') continue;
    const lista = esObjeto(llamada.entrada) ? llamada.entrada['ids'] : null;
    if (!Array.isArray(lista)) continue;
    for (const id of lista) {
      if (typeof id === 'string' && UUID.test(id)) deprecio.add(id.toLowerCase());
    }
  }
  if (deprecio.size > 0) return [...deprecio].slice(0, MAX_IDS_TARJETAS);

  // Lo nombrado dentro de una pregunta («¿La prefiere en pranna o en murano?») no es una
  // recomendación: en la entrevista Offi pregunta sin mostrar productos (context/12 B93).
  const afirmado = texto.replace(/¿[^¿?]*\?/g, (pregunta) => ' '.repeat(pregunta.length));
  const nombrados = new Map<string, number>();
  for (const llamada of llamadas) {
    if (llamada.fallida || !CON_PRODUCTOS.has(llamada.herramienta)) continue;
    for (const { id, referencia } of productosDe(llamada.salida)) {
      if (nombrados.has(id)) continue;
      const posicion = posicionDeReferencia(afirmado, referencia);
      if (posicion >= 0) nombrados.set(id, posicion);
    }
  }
  return [...nombrados]
    .sort((a, b) => a[1] - b[1])
    .map(([id]) => id)
    .slice(0, MAX_IDS_TARJETAS);
}
