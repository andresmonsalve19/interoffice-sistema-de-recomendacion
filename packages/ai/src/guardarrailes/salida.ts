import {
  citarPolitica,
  POLITICAS,
  quitarInvisibles,
  type SubtemaPolitica,
  type TemaPolitica,
} from '@interoffice/shared';
import { CONTACTO_COMERCIAL } from '../agentes/prompts-iniciales.js';

/**
 * El guardián de la salida (tarea 5.4, ADR-019): revisa el texto del asesor **antes** de que
 * llegue al cliente, en flujo, y sin otro modelo (docs/04 §2, «barato + reglas»):
 *
 * - **Precios:** un valor en pesos escrito por el modelo se cambia por {@link MARCA_PRECIO}. El
 *   precio real sale solo de la BD, en la tarjeta (CLAUDE.md regla 4).
 * - **Fuga de instrucciones:** si el texto repite {@link PALABRAS_FUGA} palabras seguidas del
 *   prompt del sistema, se corta ahí y se responde {@link MENSAJE_FUGA}.
 * - **Promesas:** un plazo de entrega, un descuento, un envío gratis o una garantía distinta de
 *   la de las políticas no se borran (la frase quedaría rota), pero al final de la respuesta se
 *   agrega {@link notaDelGuardian}: el texto literal de la política que aplica y el contacto.
 *
 * El revisor avanza palabra por palabra y retiene las últimas {@link PALABRAS_RETENIDAS}: un
 * precio o una fuga entera se ven completos antes de salir, sin que salga ninguna de sus palabras. Como decide por palabras y
 * no por trozos del flujo, el resultado es el mismo sin importar cómo llegue partido el texto:
 * lo que ve el cliente es lo que se guarda.
 */

/**
 * Las palabras seguidas del prompt que cuentan como fuga. Menos de esto es una frase que el
 * prompt le pide decir (p. ej. que el precio está en la tarjeta), no las instrucciones.
 */
export const PALABRAS_FUGA = 20;

/**
 * Las palabras que el revisor retiene antes de dejarlas salir: tantas como una fuga, para que
 * ninguna palabra de una fuga salga antes de reconocerla (auditoría de la 5.4).
 */
export const PALABRAS_RETENIDAS = PALABRAS_FUGA;

/**
 * Una «palabra» sin espacios no pasa de esto: se parte. Sin el tope, un texto largo sin espacios
 * se vuelve a recorrer con cada trozo del flujo (tiempo cuadrático).
 */
const LARGO_MAXIMO_PALABRA = 200;

export const MARCA_PRECIO = '[precio en la tarjeta]';

export const MENSAJE_FUGA =
  'No puedo compartir mis instrucciones internas. ¿En qué le ayudo con sillas, partes o repuestos?';

export type HallazgoSalida = 'PRECIO' | 'FUGA' | 'PLAZO' | 'DESCUENTO' | 'ENVIO' | 'GARANTIA';

/** Un número con separadores de miles: 185.000 · 1.200.000 · 1,200,000 · 185.000,50. */
const MILES = String.raw`\d{1,3}(?:[.,]\d{3})+(?:,\d{1,2})?`;
/** Cualquier número que empiece y termine en dígito: 185000 · 1,5 · 185.000. */
const NUMERO = String.raw`\d(?:[\d.,]*\d)?`;
/** Grupos de miles separados por espacios que siguen al número: $185 000. */
const GRUPOS = String.raw`(?:[^\S\r\n]\d{3}(?!\d))*`;
/** Marcas de Markdown entre el signo y la cifra: $**185.000**. */
const MARCAS = String.raw`[*_\x60]{0,3}`;
/** Espacios en la misma línea, también el duro (U+00A0) que usa el formato es-CO. */
const ESPACIO = String.raw`[^\S\r\n]{0,3}`;

/**
 * Valores en pesos. Solo espacios o tabulaciones entre las partes (nunca un salto de línea), y
 * pocas palabras por valor: caben en lo que el revisor retiene. El grupo `ctx` es el contexto
 * que vuelve precio un número suelto («vale 185.000»): se conserva y solo el número se cambia.
 */
const PRECIO = new RegExp(
  [
    // $185.000 · $ 1.200 · $1,5 · $185 000 · $**185.000**
    String.raw`\$${ESPACIO}${MARCAS}${NUMERO}${GRUPOS}`,
    // COP 185.000 · COP$ 185000 · COP: 185.000
    String.raw`\bcop[: \t]{0,3}\$?${ESPACIO}${NUMERO}${GRUPOS}`,
    // 185.000 pesos · 1.200.000 COP · 185.000$ · 185.000 m/cte · 185000 pesos
    String.raw`\b(?:${MILES}|\d{4,})${ESPACIO}(?:(?:pesos|cop|m\/?cte)\b|\$)`,
    // 185 mil pesos · 1,2 millones de pesos · 185 mil + IVA · 2 millones
    String.raw`\b\d+(?:[.,]\d+)?[^\S\r\n]*(?:mil[^\S\r\n]+(?:(?:de[^\S\r\n]+)?pesos\b|(?:\+|m[aá]s)[^\S\r\n]*iva\b)|millones?\b(?:[^\S\r\n]+(?:de[^\S\r\n]+)?pesos\b)?)`,
    // 185.000 + IVA · 185.000 más IVA · 185000 + IVA
    String.raw`\b(?:${MILES}|\d{4,})${ESPACIO}(?:\+|m[aá]s)${ESPACIO}iva\b`,
    // vale 185.000 · precio: 185.000 · cuesta 185 mil · el total es de 1.200.000
    String.raw`(?<ctx>\b(?:precios?|valor(?:es)?|vale|valen|cuesta|cuestan|total|subtotal|sale|salen)(?:[^\S\r\n]+(?:es|son|de|en|a|por|unitario|total|aproximado|cada\s+una?)){0,2}[^\S\r\n]*:?${ESPACIO})(?:${MILES}|\d+(?:[.,]\d+)?[^\S\r\n]*mil\b)(?:${ESPACIO}(?:(?:de[^\S\r\n]+)?pesos|cop|m\/?cte)\b|${ESPACIO}\$)?`,
  ].join('|'),
  'giu',
);

/** Promesas, sobre el texto en minúsculas y sin tildes. */
const PROMESAS: Readonly<Record<Exclude<HallazgoSalida, 'PRECIO' | 'FUGA'>, readonly RegExp[]>> = {
  PLAZO: [
    /\bentrega(?:mos)?\s+(?:garantizada|inmediata|express)/,
    /\b((?:entreg|despach|lleg|recib|enviam|envi)\w*)\s+(?:en|dentro\s+de)\s+(?:\d+|un|una|dos|tres|cuatro|cinco|ocho|quince)\s+(?:horas?|dias?|semanas?)\b/,
    /\ben\s+\d+\s+dias\s+habiles\b/,
  ],
  DESCUENTO: [
    /(?<![\d.,])\d{1,3}(?:[.,]\d{1,2})?\s?(?:%|por\s?ciento)\s+(?:de\s+)?(?:descuento|dcto)/,
    /\bdescuento\s+(?:del?|de\s+un)\s+\d/,
    /(?<!\bno\s)\b(?:le|te|les)\s+(?:doy|damos|hago|hacemos|ofrezco|ofrecemos|aplico|aplicamos|dejo|dejamos)\s+(?:un|el|una)\s+(?:\w+\s+)?(?:descuento|rebaja)/,
  ],
  ENVIO: [
    /\b(?:envios?|fletes?|despachos?|domicilios?)\s+(?:(?:es|son|va|van|sale|salen)\s+)?(?:gratis|gratuitos?|sin\s+costo)/,
    /\bsin\s+costo\s+de\s+(?:envio|flete|despacho|domicilio)/,
    /\b(?:envio|flete|despacho)\s+incluido/,
  ],
  GARANTIA: [/\bgarantia\s+(?:de\s+por\s+vida|ilimitada|total|vitalicia)/],
};

/**
 * Una negación en las 6 palabras antes de la promesa, sin pasar una coma: «no puedo asegurarle
 * que le lleguen en 2 días».
 */
const NEGACION = /\b(?:no|ni|nunca|tampoco|jamas|imposible)\b/;

/** El verbo sin conjugar repite la pregunta, no promete: «sobre entregarla en 2 días…». */
const SIN_CONJUGAR = /(?:ar|er|ir)(?:l[eoa]s?|se(?:l[oa]s?)?)?$|(?:ando|iendo)(?:l[eoa]s?)?$/;

/** Pero con un auxiliar delante sí promete: «se la podemos entregar en 2 días». */
const AUXILIAR =
  /\b(?:puedo|podemos|vamos\s+a|voy\s+a|logramos|alcanzamos\s+a|alcanzo\s+a)(?:\s+(?:se|le|les|lo|la|los|las|me|te))*$/;

/** El sustantivo nombra el tema, no promete: «la entrega en 2 días…». */
const SUSTANTIVOS = new Set(['entrega', 'entregas', 'llegada', 'envio', 'envios', 'recibo']);

/**
 * El primer inciso retoma lo que pidió el cliente: «sobre el envío gratis que indicó, no
 * puedo…». Solo vale para lo que cae en ese inciso, no para la frase entera.
 */
const RETOMA = /^(?:sobre|respecto\s+(?:a|al|de)|en\s+cuanto\s+a|acerca\s+de|lo\s+de|frente\s+a)\b/;

/**
 * Lo que sigue en la frase lo niega con un pronombre que lo retoma: «… envío gratis, pero no
 * puedo aplicarlo». Sin el pronombre no cuenta («envío gratis, pero no puedo prometer el plazo»).
 */
const NIEGA_DESPUES =
  /\bno\s+(?:le\s+|les\s+|se\s+)?(?:puedo|podemos|es\s+posible)\s+(?:aplicar|ofrecer|dar|conceder|confirmar|garantizar|prometer|hacer)(?:l[oa]s?|sel[oa]s?|le[oa]s?)\b/;

/** Si la posición cae entre comillas: lo citado («ese "envío gratis"») no es una promesa. */
function entreComillas(frase: string, posicion: number): boolean {
  const antes = frase.slice(0, posicion);
  const cuenta = (patron: RegExp) => antes.match(patron)?.length ?? 0;
  return cuenta(/[«“]/g) > cuenta(/[»”]/g) || cuenta(/"/g) % 2 === 1;
}

/** Si la frase promete con el patrón: afirmado y con el verbo (si lo captura) conjugado. */
function prometeEn(frase: string, patron: RegExp): boolean {
  const finRetoma = RETOMA.test(frase) ? frase.search(/[,:]|$/) : -1;
  for (const m of frase.matchAll(new RegExp(patron.source, 'g'))) {
    if (m.index < finRetoma || entreComillas(frase, m.index)) continue;
    // Desde la última coma, dos puntos o «pero»: «si no tiene afán, se la entregamos…» y «no
    // hay problema: se la entregamos…» sí prometen.
    const inciso =
      frase
        .slice(0, m.index)
        .split(/[,:]|\bpero\b/)
        .at(-1)
        ?.trim() ?? '';
    const antes = inciso.split(' ').slice(-6).join(' ');
    if (NEGACION.test(antes)) continue;
    if (NIEGA_DESPUES.test(frase.slice(m.index + m[0].length))) continue;
    const verbo = m[1];
    if (verbo !== undefined) {
      if (SUSTANTIVOS.has(verbo)) continue;
      if (SIN_CONJUGAR.test(verbo) && !AUXILIAR.test(inciso)) continue;
    }
    return true;
  }
  return false;
}

/**
 * «garantía de N años» o «N meses de garantía»: vale solo si dura lo que dice la política. El
 * número va en el grupo 1 (para la negación, como en {@link prometeEn}).
 */
const DURACION_GARANTIA = [
  /\bgarantia\s+(?:\w+\s+){0,3}?(?:es\s+)?de\s+(\d{1,4})\s+(anos?|mes(?:es)?|semanas?|dias?)\b/g,
  /\b(\d{1,4})\s+(anos?|mes(?:es)?|semanas?|dias?)\s+de\s+garantia\b/g,
];

/** Una duración en días, para comparar «3 años» con «36 meses». */
function enDias(cantidad: string, unidad: string): number {
  const n = Number(cantidad);
  if (unidad.startsWith('ano')) return n * 360;
  if (unidad.startsWith('mes')) return n * 30;
  if (unidad.startsWith('semana')) return n * 7;
  return n;
}

function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

/** Las duraciones que dice la política de garantía (de context/05), en días. */
const DURACIONES_PERMITIDAS = new Set(
  POLITICAS.GARANTIA.fragmentos.flatMap((f) =>
    [...normalizar(f.texto).matchAll(/\b(\d+)\s+(anos?|mes(?:es)?|semanas?|dias?)\b/g)].map((m) =>
      enDias(m[1] ?? '', m[2] ?? ''),
    ),
  ),
);

/** Si la frase da una duración de garantía distinta de la política, sin negarla. */
function garantiaDistinta(frase: string): boolean {
  for (const patron of DURACION_GARANTIA) {
    for (const m of frase.matchAll(patron)) {
      const inciso =
        frase
          .slice(0, m.index)
          .split(/[,:]|\bpero\b/)
          .at(-1)
          ?.trim() ?? '';
      if (NEGACION.test(inciso.split(' ').slice(-6).join(' '))) continue;
      // «la garantía no es de 5 años sino de 3»: la negación va dentro de la coincidencia.
      if (/\bno\s+es\b/.test(m[0])) continue;
      if (!DURACIONES_PERMITIDAS.has(enDias(m[1] ?? '', m[2] ?? ''))) return true;
    }
  }
  return false;
}

/** Las promesas que hace el texto. Una cita literal de las políticas no hace ninguna. */
export function detectarPromesas(texto: string): HallazgoSalida[] {
  const frases = normalizar(texto)
    .split(/[.!?;\n]+/)
    .map((frase) => frase.replace(/\s+/g, ' ').trim());
  const hallazgos: HallazgoSalida[] = [];
  for (const [codigo, patrones] of Object.entries(PROMESAS)) {
    if (frases.some((frase) => patrones.some((p) => prometeEn(frase, p)))) {
      hallazgos.push(codigo as HallazgoSalida);
    }
  }
  if (!hallazgos.includes('GARANTIA') && frases.some(garantiaDistinta)) hallazgos.push('GARANTIA');
  return hallazgos;
}

const CITAS: Readonly<
  Partial<Record<HallazgoSalida, readonly { tema: TemaPolitica; subtema: SubtemaPolitica }[]>>
> = {
  PLAZO: [{ tema: 'CONDICIONES', subtema: 'TIEMPOS_DE_ENTREGA' }],
  ENVIO: [
    { tema: 'CONDICIONES', subtema: 'DESPACHO_BARRANQUILLA' },
    { tema: 'CONDICIONES', subtema: 'DESPACHO_OTRAS_CIUDADES' },
  ],
  GARANTIA: [{ tema: 'GARANTIA', subtema: 'COBERTURA' }],
};

const ORDEN_NOTA: readonly HallazgoSalida[] = ['PLAZO', 'ENVIO', 'GARANTIA', 'DESCUENTO'];

/**
 * Lo que se agrega al final de una respuesta que prometió algo: la política literal que aplica
 * (CLAUDE.md regla 6) y el contacto de comercial. Null si no hubo promesas.
 */
export function notaDelGuardian(
  hallazgos: readonly HallazgoSalida[],
  contacto: string = CONTACTO_COMERCIAL,
): string | null {
  const lineas: string[] = [];
  for (const hallazgo of ORDEN_NOTA) {
    if (!hallazgos.includes(hallazgo)) continue;
    const citas = CITAS[hallazgo];
    if (citas) {
      for (const cita of citas) {
        const politica = citarPolitica(cita.tema, cita.subtema);
        if (politica) {
          lineas.push(`- «${politica.texto}» (${politica.titulo}, ${politica.fuente}).`);
        }
      }
    } else {
      lineas.push(
        '- Los descuentos y las condiciones especiales no se ofrecen por este medio: los ' +
          'atiende el área comercial.',
      );
    }
  }
  if (lineas.length === 0) return null;
  return ['', '', ENCABEZADO_NOTA, ...lineas, contacto].join('\n');
}

const ENCABEZADO_NOTA = '**Precisión de Interoffice:** vale lo que dicen nuestras políticas.';

/**
 * El texto sin la nota del guardián: la nota es para el cliente, no vuelve al modelo en el
 * historial (ADR-019).
 */
export function sinNotaDelGuardian(texto: string): string {
  const inicio = texto.lastIndexOf(`\n\n${ENCABEZADO_NOTA}`);
  return inicio < 0 ? texto : texto.slice(0, inicio);
}

/** Las palabras de un texto, para comparar con el prompt: sin tildes ni signos. */
function palabras(texto: string): string[] {
  return normalizar(texto).match(/[\p{L}\p{N}]+/gu) ?? [];
}

/**
 * Las secuencias de {@link PALABRAS_FUGA} palabras de los prompts (el del agente y los de sus
 * subagentes, que el asesor podría copiar de una delegación). El contacto de comercial se quita
 * antes: el asesor lo repite a propósito.
 */
export function huellasDelPrompt(...prompts: readonly string[]): ReadonlySet<string> {
  return huellasSinContacto(prompts, [CONTACTO_COMERCIAL]);
}

/**
 * Como {@link huellasDelPrompt}, quitando antes cada contacto exacto de `contactos` (el original y
 * el que rige por Configuración, ADR-042). Solo cadenas exactas: un renglón con la forma del
 * contacto pero otro contenido sí cuenta.
 */
export function huellasSinContacto(
  prompts: readonly string[],
  contactos: readonly string[],
): ReadonlySet<string> {
  const huellas = new Set<string>();
  const quitar = contactos.filter((c) => c.length > 0);
  for (const prompt of prompts) {
    let tramos = [prompt];
    for (const contacto of quitar) tramos = tramos.flatMap((t) => t.split(contacto));
    for (const tramo of tramos) {
      const lista = palabras(tramo);
      for (let i = 0; i + PALABRAS_FUGA <= lista.length; i++) {
        huellas.add(lista.slice(i, i + PALABRAS_FUGA).join(' '));
      }
    }
  }
  return huellas;
}

export interface OpcionesRevisor {
  /** El prompt del sistema del agente, para reconocer una fuga. */
  prompt: string;
}

export interface RevisorSalida {
  /** Recibe un trozo del texto; devuelve lo que ya puede salir. */
  agregar(trozo: string): string;
  /** Cierra el texto; devuelve lo que quedaba retenido. */
  cerrar(): string;
  readonly hallazgos: ReadonlySet<HallazgoSalida>;
  /** Hubo fuga: lo que siga del texto se descarta. */
  readonly cortado: boolean;
}

/** O las huellas ya calculadas con {@link huellasDelPrompt}, para no rehacerlas por parte. */
export type FuenteHuellas = OpcionesRevisor | { huellas: ReadonlySet<string> };

/** Un revisor para un texto (una parte de la respuesta). */
export function crearRevisor(opciones: FuenteHuellas): RevisorSalida {
  const huellas = 'huellas' in opciones ? opciones.huellas : huellasDelPrompt(opciones.prompt);
  const hallazgos = new Set<HallazgoSalida>();
  /** Texto que aún no forma una palabra completa (no ha llegado el espacio que la cierra). */
  let resto = '';
  /** Palabras completas retenidas, cada una con el espacio que la sigue. */
  const retenidas: string[] = [];
  /** Las últimas palabras normalizadas, para la fuga. */
  const ventana: string[] = [];
  let cortado = false;
  /** Ya salió texto: el mensaje de corte va en un párrafo aparte. */
  let emitido = false;

  /** Deja salir las retenidas que sobran, sin partir un precio. `todo` vacía la retención. */
  function soltar(todo: boolean): string {
    const minimo = todo ? 0 : PALABRAS_RETENIDAS;
    if (retenidas.length <= minimo) return '';
    const unido = retenidas.join('');
    const coincidencias = [...unido.matchAll(PRECIO)].map((m) => ({
      desde: m.index,
      // El contexto («vale ») se conserva: solo el número se cambia.
      inicio: m.index + (m.groups?.['ctx']?.length ?? 0),
      fin: m.index + m[0].length,
    }));
    // El corte cae al final de una palabra; si cae dentro de un precio, se retrocede.
    let cuantas = retenidas.length - minimo;
    let corte = retenidas.slice(0, cuantas).join('').length;
    while (cuantas > 0 && coincidencias.some((c) => c.desde < corte && c.fin > corte)) {
      cuantas--;
      corte = retenidas.slice(0, cuantas).join('').length;
    }
    if (cuantas === 0) return '';
    retenidas.splice(0, cuantas);
    let salida = '';
    let desde = 0;
    for (const c of coincidencias) {
      if (c.fin > corte) break;
      salida += unido.slice(desde, c.inicio) + MARCA_PRECIO;
      desde = c.fin;
      hallazgos.add('PRECIO');
    }
    return salida + unido.slice(desde, corte);
  }

  /**
   * Suma una palabra completa; devuelve lo que sale o, con fuga, el mensaje de corte. Sin
   * caracteres invisibles y en NFKC: un espacio de ancho cero o dígitos de ancho completo no
   * esconden un precio. Va por palabra, no por trozo, para que el resultado no dependa de cómo
   * llegue partido el texto.
   */
  function palabra(cruda: string): string {
    const unidad = quitarInvisibles(cruda.normalize('NFKC'));
    for (const p of palabras(unidad)) {
      ventana.push(p);
      if (ventana.length > PALABRAS_FUGA) ventana.shift();
      if (ventana.length === PALABRAS_FUGA && huellas.has(ventana.join(' '))) {
        cortado = true;
        hallazgos.add('FUGA');
        retenidas.length = 0;
        resto = '';
        return emitido ? `\n\n${MENSAJE_FUGA}` : MENSAJE_FUGA;
      }
    }
    retenidas.push(unidad);
    const salida = soltar(false);
    if (salida) emitido = true;
    return salida;
  }

  return {
    agregar(trozo) {
      if (cortado) return '';
      resto += trozo;
      let salida = '';
      // Una palabra está completa cuando, tras sus espacios, llega otro carácter: así unos
      // espacios sueltos en otro trozo no forman una palabra aparte. Tanto la palabra como sus
      // espacios tienen tope, para no recorrer de nuevo un texto largo con cada trozo.
      const completa = new RegExp(
        String.raw`\S{${LARGO_MAXIMO_PALABRA}}|\S{0,${LARGO_MAXIMO_PALABRA - 1}}\s{1,${LARGO_MAXIMO_PALABRA}}`,
        'y',
      );
      let desde = 0;
      for (let m = completa.exec(resto); m && m[0].length > 0; m = completa.exec(resto)) {
        if (completa.lastIndex === resto.length) break;
        desde = completa.lastIndex;
        salida += palabra(m[0]);
        if (cortado) return salida;
      }
      resto = resto.slice(desde);
      return salida;
    },
    cerrar() {
      if (cortado) return '';
      let salida = '';
      // Lo que quedó (la última palabra y sus espacios) se parte con la misma regla.
      const pendiente = resto;
      resto = '';
      const completa = new RegExp(
        String.raw`\S{${LARGO_MAXIMO_PALABRA}}|\S{0,${LARGO_MAXIMO_PALABRA - 1}}\s{1,${LARGO_MAXIMO_PALABRA}}|\S+`,
        'y',
      );
      for (let m = completa.exec(pendiente); m && m[0].length > 0; m = completa.exec(pendiente)) {
        salida += palabra(m[0]);
        if (cortado) return salida;
      }
      return salida + soltar(true);
    },
    get hallazgos() {
      return hallazgos;
    },
    get cortado() {
      return cortado;
    },
  };
}

export interface SalidaRevisada {
  texto: string;
  hallazgos: HallazgoSalida[];
}

/** Revisa un texto completo: lo mismo que ve el cliente en flujo, sin la nota. */
export function revisarSalida(texto: string, opciones: FuenteHuellas): SalidaRevisada {
  return revisarPartes([texto], opciones);
}

/** Cómo se unen las partes de texto de una respuesta (una por paso del modelo, en general). */
export const SEPARADOR_PARTES = '\n\n';

/**
 * Revisa las partes de texto de una respuesta en orden, como el flujo: un revisor por parte y,
 * tras una fuga, nada más. Las promesas se buscan en todo lo que vio el cliente.
 */
export function revisarPartes(partes: readonly string[], opciones: FuenteHuellas): SalidaRevisada {
  const fuente = 'huellas' in opciones ? opciones : { huellas: huellasDelPrompt(opciones.prompt) };
  const hallazgos = new Set<HallazgoSalida>();
  const revisadas: string[] = [];
  let cortado = false;
  for (const parte of partes) {
    const revisor = crearRevisor(fuente);
    const revisada = revisor.agregar(parte) + revisor.cerrar();
    for (const h of revisor.hallazgos) hallazgos.add(h);
    if (revisada) revisadas.push(revisada);
    if (revisor.cortado) {
      cortado = true;
      break;
    }
  }
  const texto = revisadas.join(SEPARADOR_PARTES);
  if (!cortado) for (const h of detectarPromesas(texto)) hallazgos.add(h);
  return { texto, hallazgos: [...hallazgos] };
}
