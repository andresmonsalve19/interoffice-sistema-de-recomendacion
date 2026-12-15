/**
 * Lectura del XML de las partes del .xlsx, con la misma configuración en toda la revisión:
 * UTF-8 estricto y saxes, el parser de exceljs, con espacios de nombres, sin CDATA ni DOCTYPE.
 */
import { SaxesParser, type SaxesTagNS } from 'saxes';
import { ArchivoInvalidoError, danado } from './errores.js';

/** Espacio de nombres de SpreadsheetML (el de los elementos de exceljs). */
export const ESPACIO_PRINCIPAL = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
/** Espacio de nombres de Markup Compatibility (`mc:AlternateContent`). */
const ESPACIO_MCE = 'http://schemas.openxmlformats.org/markup-compatibility/2006';

const decodificador = new TextDecoder('utf-8', { fatal: true });

/** El XML de una parte: UTF-8 válido, sin declarar otra codificación (Excel solo escribe UTF-8). */
export function texto(datos: Uint8Array): string {
  let xml: string;
  try {
    xml = decodificador.decode(datos);
  } catch {
    throw danado('codificación');
  }
  if (/^<\?xml[^>]*\sencoding\s*=\s*["'](?!utf-8["'])/i.test(xml)) throw danado('codificación');
  return xml;
}

export interface ManejadoresXml {
  alAbrir: (nodo: SaxesTagNS) => void;
  /**
   * Rechazar comentarios e instrucciones de procesamiento (Excel no los escribe en las partes de
   * SpreadsheetML). Un `</definedNames>` escondido en un comentario engañaba la limpieza de los
   * nombres definidos, que es texto (auditoría de la 2.7).
   */
  sinComentarios?: boolean;
  alTexto?: ((texto: string) => void) | undefined;
  alCerrar?: (nodo: SaxesTagNS) => void;
}

/**
 * Recorre un XML con saxes, resolviendo los espacios de nombres. Si el XML está mal formado,
 * exceljs también fallaría: se rechaza, con `detalle` en el mensaje. También se rechazan el
 * DOCTYPE y el CDATA: exceljs descarta el CDATA y Excel lo lee, así que `<v>25<![CDATA[0000]]></v>`
 * se ve 250000 y se importaba 25 (Excel nunca escribe ninguno de los dos).
 */
export function recorrerXml(xml: string, manejadores: ManejadoresXml, detalle: string): void {
  const parser = new SaxesParser({ xmlns: true });
  parser.on('opentag', manejadores.alAbrir);
  for (const evento of ['cdata', 'doctype'] as const) {
    parser.on(evento, () => {
      throw danado(detalle);
    });
  }
  if (manejadores.sinComentarios) {
    for (const evento of ['comment', 'processinginstruction'] as const) {
      parser.on(evento, () => {
        throw danado(detalle);
      });
    }
  }
  if (manejadores.alTexto) parser.on('text', manejadores.alTexto);
  if (manejadores.alCerrar) parser.on('closetag', manejadores.alCerrar);
  try {
    parser.write(xml).close();
  } catch (error) {
    if (error instanceof ArchivoInvalidoError) throw error;
    throw danado(detalle, { cause: error });
  }
}

/** Atributos lógicos de las partes de SpreadsheetML que cambian lo que se ve o se lee. */
const BOOLEANOS = [
  'hidden',
  'zeroHeight',
  'customHeight',
  'customWidth',
  'collapsed',
  'applyNumberFormat',
  'showZeros',
];

export interface EventosXml {
  alTexto?: (texto: string) => void;
  alCerrar?: (nombre: string) => void;
  /**
   * La parte es de SpreadsheetML y la lee exceljs (libro, hojas, textos, estilos): además va sin
   * comentarios ni instrucciones de procesamiento (`ManejadoresXml.sinComentarios`). exceljs
   * compara los nombres tal cual, sin espacios de nombres, y Excel los resuelve: `<x:row>` con
   * x = SpreadsheetML es una fila para Excel y nada para exceljs, y `<row xmlns="otro">` al revés.
   * Por eso un elemento va sin prefijo si y solo si es de SpreadsheetML, y no hay elementos de
   * SpreadsheetML dentro de `mc:AlternateContent` (Excel elige una opción; exceljs las lee todas).
   */
  principal?: boolean;
}

/**
 * Recorre las etiquetas de una parte. Los elementos de SpreadsheetML llegan por su nombre local;
 * los demás, con su prefijo (`x14:ext`). Los atributos, por su nombre tal cual.
 */
export function recorrerEtiquetas(
  xml: string,
  alAbrir: (nombre: string, atributos: Record<string, string>) => void,
  { alTexto, alCerrar, principal = false }: EventosXml = {},
): void {
  const nombre = (nodo: SaxesTagNS) => (nodo.uri === ESPACIO_PRINCIPAL ? nodo.local : nodo.name);
  let alternativas = 0;
  recorrerXml(
    xml,
    {
      alAbrir: (nodo) => {
        if (principal) {
          if ((nodo.uri === ESPACIO_PRINCIPAL) !== (nodo.prefix === '')) {
            throw danado('espacio de nombres');
          }
          if (nodo.uri === ESPACIO_MCE && nodo.local === 'AlternateContent') alternativas++;
          else if (alternativas > 0 && nodo.uri === ESPACIO_PRINCIPAL) {
            throw danado('contenido alternativo');
          }
        }
        const atributos: Record<string, string> = {};
        for (const [clave, atributo] of Object.entries(nodo.attributes)) {
          atributos[clave] = atributo.value;
        }
        if (principal) {
          // exceljs solo entiende "1" y "true"; Excel también " 1" (xsd:boolean admite espacios).
          for (const booleano of BOOLEANOS) {
            const valor = atributos[booleano];
            if (valor !== undefined && !/^(?:0|1|true|false)$/.test(valor)) {
              throw danado('atributo');
            }
          }
        }
        alAbrir(nombre(nodo), atributos);
      },
      sinComentarios: principal,
      alTexto,
      alCerrar: (nodo) => {
        if (principal && nodo.uri === ESPACIO_MCE && nodo.local === 'AlternateContent') {
          alternativas--;
        }
        alCerrar?.(nombre(nodo));
      },
    },
    'XML',
  );
}

/**
 * Dónde va cada elemento que exceljs lee de una parte. exceljs busca esos nombres a cualquier
 * profundidad (dentro de un elemento que no conoce, p. ej. un `<ext>`, también) y se queda con el
 * último; Excel solo los lee en su lugar. Por eso cada uno debe estar bajo su padre y, si se marca,
 * una sola vez.
 */
export interface Ubicaciones {
  raiz: string;
  padres: Record<string, readonly string[]>;
  unicos: ReadonlySet<string>;
  /** Revisión de los atributos de un elemento (lanza si no se aceptan). */
  atributos?: (nombre: string, atributos: Record<string, string>) => void;
}

/** Lleva la cuenta de dónde va cada elemento; lanza si uno no está en su lugar. */
export function revisorDeUbicaciones(
  ubicaciones: Ubicaciones,
): (nombre: string, padre: string | undefined) => void {
  const vistos = new Set<string>();
  return (nombre, padre) => {
    const padres = ubicaciones.padres[nombre];
    const valido =
      padre === undefined
        ? nombre === ubicaciones.raiz
        : nombre !== ubicaciones.raiz && (!padres || padres.includes(padre));
    // Sin repetir el nombre: es texto del archivo.
    if (!valido) throw danado('estructura');
    if (ubicaciones.unicos.has(nombre)) {
      if (vistos.has(nombre)) throw danado('estructura');
      vistos.add(nombre);
    }
  };
}
