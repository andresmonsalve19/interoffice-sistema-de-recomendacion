import {
  citarPolitica,
  POLITICAS,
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
 * precio o el comienzo de una fuga se ven completos antes de salir. Como decide por palabras y
 * no por trozos del flujo, el resultado es el mismo sin importar cómo llegue partido el texto:
 * lo que ve el cliente es lo que se guarda.
 */

/** Las palabras que el revisor retiene antes de dejarlas salir. */
export const PALABRAS_RETENIDAS = 8;

/**
 * Las palabras seguidas del prompt que cuentan como fuga. Menos de esto es una frase que el
 * prompt le pide decir (p. ej. que el precio está en la tarjeta), no las instrucciones.
 */
export const PALABRAS_FUGA = 20;

export const MARCA_PRECIO = '[precio en la tarjeta]';

export const MENSAJE_FUGA =
  'No puedo compartir mis instrucciones internas. ¿En qué le ayudo con sillas, partes o repuestos?';

export type HallazgoSalida = 'PRECIO' | 'FUGA' | 'PLAZO' | 'DESCUENTO' | 'ENVIO' | 'GARANTIA';

/**
 * Valores en pesos. Solo espacios o tabulaciones entre las partes (nunca un salto de línea), y
 * a lo sumo cuatro palabras por valor: caben en lo que el revisor retiene.
 */
const PRECIO = new RegExp(
  [
    // $185.000 · $ 1.200 · $1,5
    String.raw`\$[ \t]?\d(?:[\d.,]*\d)?`,
    // COP 185.000 · COP$ 185000
    String.raw`\bcop[ \t]?\$?[ \t]?\d(?:[\d.,]*\d)?`,
    // 185.000 pesos · 1.200.000 COP
    String.raw`\b\d{1,3}(?:\.\d{3})+(?:,\d+)?[ \t]*(?:pesos|cop)\b`,
    // 185 mil pesos · 1,2 millones de pesos
    String.raw`\b\d+(?:[.,]\d+)?[ \t]*(?:mil|millones?)[ \t]+(?:de[ \t]+)?pesos\b`,
    // 185.000 + IVA · 185.000 más IVA
    String.raw`\b\d{1,3}(?:\.\d{3})+(?:,\d+)?[ \t]*(?:\+|más)[ \t]*iva\b`,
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
    /\d+(?:[.,]\d+)?\s?(?:%|por\s?ciento)\s+(?:de\s+)?(?:descuento|dcto)/,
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
const SIN_CONJUGAR = /(?:ar|er|ir)(?:l[oa]s?|se(?:l[oa]s?)?)?$|(?:ando|iendo)(?:l[oa]s?)?$/;

/** El sustantivo nombra el tema, no promete: «la entrega en 2 días…». */
const SUSTANTIVOS = new Set(['entrega', 'entregas', 'llegada', 'envio', 'envios', 'recibo']);

/** La frase retoma lo que pidió el cliente: «sobre el envío gratis que indicó, no puedo…». */
const RETOMA = /^(?:sobre|respecto\s+(?:a|al|de)|en\s+cuanto\s+a|acerca\s+de|lo\s+de|frente\s+a)\b/;

/** Si la frase promete con el patrón: afirmado y con el verbo (si lo captura) conjugado. */
function prometeEn(frase: string, patron: RegExp): boolean {
  if (RETOMA.test(frase)) return false;
  for (const m of frase.matchAll(new RegExp(patron.source, 'g'))) {
    // Desde la última coma: «si no tiene afán, se la entregamos…» sí promete.
    const inciso = frase.slice(0, m.index).split(',').at(-1) ?? '';
    const antes = inciso.trim().split(' ').slice(-6).join(' ');
    if (NEGACION.test(antes)) continue;
    if (m[1] !== undefined && (SIN_CONJUGAR.test(m[1]) || SUSTANTIVOS.has(m[1]))) continue;
    return true;
  }
  return false;
}

/** «garantía de N años» o «N años de garantía»: vale solo si N es el de la política. */
const DURACION_GARANTIA = [
  /\bgarantia\s+(?:\w+\s+){0,3}?(?:es\s+)?de\s+(\d+)\s+(anos?|mes(?:es)?)\b/g,
  /\b(\d+)\s+(anos?|mes(?:es)?)\s+de\s+garantia\b/g,
];

function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

/** Las duraciones que dice la política de garantía, p. ej. «3 anos» (de context/05). */
const DURACIONES_PERMITIDAS = new Set(
  POLITICAS.GARANTIA.fragmentos.flatMap((f) =>
    [...normalizar(f.texto).matchAll(/\b(\d+)\s+(anos?|mes(?:es)?)\b/g)].map(
      (m) => `${m[1]} ${m[2]?.startsWith('ano') ? 'anos' : 'meses'}`,
    ),
  ),
);

/** Las promesas que hace el texto. Una cita literal de las políticas no hace ninguna. */
export function detectarPromesas(texto: string): HallazgoSalida[] {
  const frases = normalizar(texto)
    .split(/[.!?;\n]+/)
    .map((frase) => frase.replace(/\s+/g, ' ').trim());
  const plano = frases.join(' . ');
  const hallazgos: HallazgoSalida[] = [];
  for (const [codigo, patrones] of Object.entries(PROMESAS)) {
    if (frases.some((frase) => patrones.some((p) => prometeEn(frase, p)))) {
      hallazgos.push(codigo as HallazgoSalida);
    }
  }
  if (!hallazgos.includes('GARANTIA')) {
    const duraciones = DURACION_GARANTIA.flatMap((p) => [...plano.matchAll(p)]).map(
      (m) => `${m[1]} ${m[2]?.startsWith('ano') ? 'anos' : 'meses'}`,
    );
    if (duraciones.some((d) => !DURACIONES_PERMITIDAS.has(d))) hallazgos.push('GARANTIA');
  }
  return hallazgos;
}

const CITAS: Readonly<
  Partial<Record<HallazgoSalida, { tema: TemaPolitica; subtema: SubtemaPolitica }>>
> = {
  PLAZO: { tema: 'CONDICIONES', subtema: 'TIEMPOS_DE_ENTREGA' },
  ENVIO: { tema: 'CONDICIONES', subtema: 'DESPACHO_OTRAS_CIUDADES' },
  GARANTIA: { tema: 'GARANTIA', subtema: 'COBERTURA' },
};

const ORDEN_NOTA: readonly HallazgoSalida[] = ['PLAZO', 'ENVIO', 'GARANTIA', 'DESCUENTO'];

/**
 * Lo que se agrega al final de una respuesta que prometió algo: la política literal que aplica
 * (CLAUDE.md regla 6) y el contacto de comercial. Null si no hubo promesas.
 */
export function notaDelGuardian(hallazgos: readonly HallazgoSalida[]): string | null {
  const lineas: string[] = [];
  for (const hallazgo of ORDEN_NOTA) {
    if (!hallazgos.includes(hallazgo)) continue;
    const cita = CITAS[hallazgo];
    if (cita) {
      const politica = citarPolitica(cita.tema, cita.subtema);
      if (politica) lineas.push(`- «${politica.texto}» (${politica.titulo}, ${politica.fuente}).`);
    } else {
      lineas.push(
        '- Los descuentos y las condiciones especiales no se ofrecen por este medio: los ' +
          'atiende el área comercial.',
      );
    }
  }
  if (lineas.length === 0) return null;
  return [
    '',
    '',
    '**Precisión de Interoffice:** vale lo que dicen nuestras políticas.',
    ...lineas,
    CONTACTO_COMERCIAL,
  ].join('\n');
}

/** Las palabras de un texto, para comparar con el prompt: sin tildes ni signos. */
function palabras(texto: string): string[] {
  return normalizar(texto).match(/[\p{L}\p{N}]+/gu) ?? [];
}

/**
 * Las secuencias de {@link PALABRAS_FUGA} palabras del prompt. El contacto de comercial se
 * quita antes: el asesor lo repite a propósito.
 */
export function huellasDelPrompt(prompt: string): ReadonlySet<string> {
  const huellas = new Set<string>();
  for (const tramo of prompt.split(CONTACTO_COMERCIAL)) {
    const lista = palabras(tramo);
    for (let i = 0; i + PALABRAS_FUGA <= lista.length; i++) {
      huellas.add(lista.slice(i, i + PALABRAS_FUGA).join(' '));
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

  /** Deja salir las retenidas que sobran, sin partir un precio. `todo` vacía la retención. */
  function soltar(todo: boolean): string {
    const minimo = todo ? 0 : PALABRAS_RETENIDAS;
    if (retenidas.length <= minimo) return '';
    const unido = retenidas.join('');
    const coincidencias = [...unido.matchAll(PRECIO)].map((m) => ({
      inicio: m.index,
      fin: m.index + m[0].length,
    }));
    // El corte cae al final de una palabra; si cae dentro de un precio, se retrocede.
    let cuantas = retenidas.length - minimo;
    let corte = retenidas.slice(0, cuantas).join('').length;
    while (cuantas > 0 && coincidencias.some((c) => c.inicio < corte && c.fin > corte)) {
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

  /** Suma una palabra completa; devuelve lo que sale o, con fuga, el mensaje de corte. */
  function palabra(unidad: string): string {
    for (const p of palabras(unidad)) {
      ventana.push(p);
      if (ventana.length > PALABRAS_FUGA) ventana.shift();
      if (ventana.length === PALABRAS_FUGA && huellas.has(ventana.join(' '))) {
        cortado = true;
        hallazgos.add('FUGA');
        retenidas.length = 0;
        resto = '';
        return MENSAJE_FUGA;
      }
    }
    retenidas.push(unidad);
    return soltar(false);
  }

  return {
    agregar(trozo) {
      if (cortado) return '';
      resto += trozo;
      let salida = '';
      // Una palabra está completa cuando llega el espacio que la sigue.
      const completa = /\S*\s+/y;
      let desde = 0;
      for (let m = completa.exec(resto); m && m[0].length > 0; m = completa.exec(resto)) {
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
      if (resto.length > 0) {
        salida += palabra(resto);
        resto = '';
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
  const revisor = crearRevisor(opciones);
  const revisado = revisor.agregar(texto) + revisor.cerrar();
  const hallazgos = new Set(revisor.hallazgos);
  if (!revisor.cortado) for (const h of detectarPromesas(revisado)) hallazgos.add(h);
  return { texto: revisado, hallazgos: [...hallazgos] };
}
