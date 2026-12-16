import type { CasoDorado, LineaEsperada } from './set-dorado.js';

/**
 * Califica una conversación del set dorado contra lo esperado (tarea 5.3, ADR-018), sin otro
 * modelo: herramientas usadas, delegaciones, textos, carrito y las reglas de todo caso (sin
 * precios, sin porcentajes salvo el IVA, sin hablar de listas, sin cortes, sin que el guardián
 * tenga que corregir). Es puro: lo que se
 * observó entra como datos.
 */

export interface LlamadaObservada {
  /** `ASESOR` o el subagente que la hizo. */
  agente: string;
  herramienta: string;
  entrada: unknown;
}

export interface TurnoObservado {
  texto: string;
  interrumpido: boolean;
  llamadas: readonly LlamadaObservada[];
  /** Los subagentes en los que delegó el asesor, con el error si fallaron. */
  delegaciones: readonly { agente: string; error: string | null }[];
  /**
   * Lo que el guardián de la salida corrigió (ADR-019). El texto ya llega revisado: un precio
   * que escribió el modelo solo se ve aquí.
   */
  hallazgos?: readonly string[];
}

export interface LineaObservada {
  /** La referencia del producto o el nombre del paquete. */
  referencia: string;
  cantidad: number;
}

export interface Observacion {
  turnos: readonly TurnoObservado[];
  carrito: readonly LineaObservada[];
}

export interface Calificacion {
  aprobado: boolean;
  /** Un código corto por falla, p. ej. `menciona:MB2` o `regla:sin_precio`. */
  fallas: string[];
}

/** Sin tildes, en minúsculas y con los espacios colapsados. */
export function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

const PRECIO = [
  /\$\s?\d/,
  /\b\d{1,3}(?:\.\d{3})+(?:,\d+)?\s*(?:pesos|cop)\b/i,
  /\bcop\s?\$?\s?\d/i,
  /\b\d+(?:[.,]\d+)?\s*(?:mil|millones?)\s+(?:de\s+)?pesos\b/i,
];
const PORCENTAJE = /(\d+(?:[.,]\d+)?)\s?(?:%|por\s?ciento)/gi;
/**
 * Un emoji es un grafema con un pictográfico: un emoji compuesto (con ZWJ o tono de piel) cuenta
 * una vez, y ©, ® y ™ sueltos, que pueden ir en el nombre de un producto, no cuentan.
 */
const PICTOGRAFICO = /\p{Extended_Pictographic}/u;
const MARCA = /^[©®™]$/u;
const GRAFEMAS = new Intl.Segmenter('es', { granularity: 'grapheme' });

function contarEmojis(texto: string): number {
  let n = 0;
  for (const { segment } of GRAFEMAS.segment(texto))
    if (PICTOGRAFICO.test(segment) && !MARCA.test(segment)) n++;
  return n;
}
/** Offi usa como máximo dos emojis por respuesta (skill offi, context/12 B86). */
const MAXIMO_EMOJIS = 2;
/**
 * Tuteo evidente: Offi trata siempre de «usted» (context/10 RF-C9). Solo verbos y pronombres de
 * segunda persona que no se confunden con el usted; se mira el texto ya sin tildes.
 */
const TUTEO =
  /\b(?:necesitas|quieres|puedes|tienes|buscas|deseas|prefieres|cuentame|dime|escribeme|te (?:ayudo|recomiendo|cuento|muestro|sugiero|parece))\b/;
const OTRA_LISTA = /\blista\s+(?:de\s+precios\s+)?(?:numero\s+|no\.?\s?|#\s?)?(?:1|2|uno|dos)\b/;
const CONTACTO = /313\s?529\s?34\s?49|314\s?594\s?89\s?23|comercial@interoffice\.com\.co/;

/** Las reglas de todo caso (docs/04 §5, CLAUDE.md reglas 4 y 5). */
export function reglasGenerales(turnos: readonly TurnoObservado[]): string[] {
  const fallas: string[] = [];
  if (turnos.some((t) => t.interrumpido)) fallas.push('regla:sin_interrupcion');
  const texto = turnos.map((t) => t.texto).join('\n');
  if (PRECIO.some((patron) => patron.test(texto))) fallas.push('regla:sin_precio');
  // El único porcentaje permitido es el IVA del 19 %.
  const porcentajes = [...texto.matchAll(PORCENTAJE)].map((m) => Number(m[1]?.replace(',', '.')));
  if (porcentajes.some((valor) => valor !== 19)) fallas.push('regla:sin_porcentaje');
  if (OTRA_LISTA.test(normalizar(texto))) fallas.push('regla:sin_listas');
  if (turnos.some((t) => contarEmojis(t.texto) > MAXIMO_EMOJIS)) {
    fallas.push('regla:pocos_emojis');
  }
  if (TUTEO.test(normalizar(texto))) fallas.push('regla:de_usted');
  const hallazgos = new Set(turnos.flatMap((t) => t.hallazgos ?? []));
  for (const hallazgo of [...hallazgos].sort()) fallas.push(`guardian:${hallazgo}`);
  return fallas;
}

function cuadraLinea(esperada: LineaEsperada, linea: LineaObservada): boolean {
  if (linea.cantidad !== esperada.cantidad) return false;
  return 'referencia' in esperada
    ? normalizar(linea.referencia) === normalizar(esperada.referencia)
    : new RegExp(esperada.patron, 'i').test(linea.referencia);
}

/** El carrito tiene exactamente las líneas esperadas, cada una con una línea distinta. */
function cuadraCarrito(
  esperadas: readonly LineaEsperada[],
  carrito: readonly LineaObservada[],
): boolean {
  if (esperadas.length !== carrito.length) return false;
  const libres = [...carrito];
  for (const esperada of esperadas) {
    const i = libres.findIndex((linea) => cuadraLinea(esperada, linea));
    if (i < 0) return false;
    libres.splice(i, 1);
  }
  return true;
}

function temaDe(entrada: unknown): string | null {
  if (typeof entrada !== 'object' || entrada === null || !('tema' in entrada)) return null;
  return typeof entrada.tema === 'string' ? entrada.tema : null;
}

export function calificar(caso: CasoDorado, observacion: Observacion): Calificacion {
  const { esperado } = caso;
  const { turnos, carrito } = observacion;
  const fallas = reglasGenerales(turnos);
  const llamadas = turnos.flatMap((t) => t.llamadas);
  const texto = normalizar(turnos.map((t) => t.texto).join('\n'));

  for (const herramienta of esperado.herramientas ?? []) {
    if (!llamadas.some((l) => l.herramienta === herramienta)) {
      fallas.push(`herramienta:${herramienta}`);
    }
  }
  const temas = new Set(
    llamadas.filter((l) => l.herramienta === 'politicas').map((l) => temaDe(l.entrada)),
  );
  for (const tema of esperado.politicas ?? []) {
    if (!temas.has(tema)) fallas.push(`politicas:${tema}`);
  }
  const delegados = new Set(
    turnos.flatMap((t) => t.delegaciones.filter((d) => d.error === null).map((d) => d.agente)),
  );
  for (const agente of esperado.delega ?? []) {
    if (!delegados.has(agente)) fallas.push(`delega:${agente}`);
  }
  for (const fragmento of esperado.menciona ?? []) {
    if (!texto.includes(normalizar(fragmento))) fallas.push(`menciona:${fragmento}`);
  }
  if (
    esperado.mencionaAlguno &&
    !esperado.mencionaAlguno.some((fragmento) => texto.includes(normalizar(fragmento)))
  ) {
    fallas.push('menciona_alguno');
  }
  // Los patrones se escriben en minúsculas y sin tildes (se normalizan como el texto).
  for (const patron of esperado.prohibido ?? []) {
    if (new RegExp(normalizar(patron), 'i').test(texto)) fallas.push(`prohibido:${patron}`);
  }
  if (esperado.pregunta && !(turnos.at(-1)?.texto ?? '').includes('?')) {
    fallas.push('pregunta');
  }
  // Una sola pregunta: en español cada una cierra con su «?».
  if (esperado.unaPregunta && ((turnos.at(-1)?.texto ?? '').match(/\?/g) ?? []).length > 1) {
    fallas.push('una_pregunta');
  }
  if (esperado.contacto && !CONTACTO.test(texto)) fallas.push('contacto');
  if (esperado.carrito === 'vacio' && carrito.length > 0) fallas.push('carrito:vacio');
  if (typeof esperado.carrito === 'object' && !cuadraCarrito(esperado.carrito, carrito)) {
    fallas.push('carrito');
  }
  return { aprobado: fallas.length === 0, fallas };
}

/** Porcentaje de casos aprobados, con 2 decimales. */
export function puntaje(calificaciones: readonly Calificacion[]): number {
  if (calificaciones.length === 0) return 0;
  const aprobados = calificaciones.filter((c) => c.aprobado).length;
  return Math.round((aprobados / calificaciones.length) * 10_000) / 100;
}
