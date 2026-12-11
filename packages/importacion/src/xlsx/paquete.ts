/**
 * Relaciones y tipos de contenido del paquete (OPC), revisados antes de entregar el libro a
 * exceljs (docs/03 §9).
 *
 * Excel abre las partes siguiendo `_rels/.rels`, `xl/_rels/workbook.xml.rels` y
 * `[Content_Types].xml`, y resuelve el espacio de nombres del `r:id` de cada hoja. exceljs usa
 * nombres de parte fijos (`xl/workbook.xml`, `xl/sharedStrings.xml`...) y el atributo `r:id` tal
 * cual. En la quinta ronda de la auditoría, unas relaciones que apuntaban a otra parte (un
 * `customXml`), un `r:id` con otro prefijo o una ruta escrita distinto (`../xl/...`,
 * `SHEET1.xml`) hacían que Excel mostrara unos datos y se importaran otros. Por eso se exige la
 * forma canónica que escribe Excel: cada relación con su tipo apunta a la parte de nombre fijo.
 */
import { SaxesParser } from 'saxes';
import { ArchivoInvalidoError, danado } from './errores.js';

const RELACIONES = 'http://schemas.openxmlformats.org/package/2006/relationships';
const TIPOS = 'http://schemas.openxmlformats.org/package/2006/content-types';
const DOCUMENTO = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PRINCIPAL = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const SPREADSHEETML = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';

/** A dónde puede apuntar cada tipo de relación del libro (ruta relativa a `xl/`). */
const DESTINOS = new Map<string, RegExp>([
  [`${DOCUMENTO}/worksheet`, /^worksheets\/sheet\d+\.xml$/],
  [`${DOCUMENTO}/sharedStrings`, /^sharedStrings\.xml$/],
  [`${DOCUMENTO}/styles`, /^styles\.xml$/],
  [`${DOCUMENTO}/theme`, /^theme\/theme\d+\.xml$/],
  [`${DOCUMENTO}/calcChain`, /^calcChain\.xml$/],
  [`${DOCUMENTO}/externalLink`, /^externalLinks\/externalLink\d+\.xml$/],
  [`${DOCUMENTO}/sheetMetadata`, /^metadata\.xml$/],
  [`${DOCUMENTO}/customXml`, /^\.\.\/customXml\/item\d+\.xml$/],
  ['http://schemas.microsoft.com/office/2017/10/relationships/person', /^persons\/person\.xml$/],
]);

/** Tipos de relación que pueden ir una sola vez. */
const UNICAS = new Set([`${DOCUMENTO}/sharedStrings`, `${DOCUMENTO}/styles`]);

/**
 * Tipos de contenido de las partes que leen Excel y exceljs, con el nombre que deben tener. Un
 * tipo de SpreadsheetML que no está aquí (plantilla, hoja de gráfico, de diálogo o de macros) se
 * rechaza: Excel lo mostraría y exceljs no.
 */
const PARTES_POR_TIPO = new Map<string, RegExp>([
  [`${SPREADSHEETML}sheet.main+xml`, /^\/xl\/workbook\.xml$/],
  [`${SPREADSHEETML}worksheet+xml`, /^\/xl\/worksheets\/sheet\d+\.xml$/],
  [`${SPREADSHEETML}sharedStrings+xml`, /^\/xl\/sharedStrings\.xml$/],
  [`${SPREADSHEETML}styles+xml`, /^\/xl\/styles\.xml$/],
]);
const TIPO_DE_LIBRO =
  /^application\/vnd\.(openxmlformats-officedocument\.spreadsheetml|ms-excel)\.[\w.-]*(main|sheet|sharedStrings|styles)\+xml$/i;

interface Elemento {
  nombre: string;
  /** Atributos sin espacio de nombres, por nombre local. */
  atributos: Record<string, string>;
}

/**
 * Hijos de la raíz de un XML de relaciones o de tipos: raíz y elementos sin prefijo en `espacio`,
 * de un solo nivel, sin texto, CDATA ni DOCTYPE.
 */
function leerLista(
  xml: string,
  espacio: string,
  raiz: string,
  hijos: readonly string[],
  parte: string,
): Elemento[] {
  const parser = new SaxesParser({ xmlns: true });
  const elementos: Elemento[] = [];
  let profundidad = 0;
  parser.on('opentag', (nodo) => {
    const nombreValido = profundidad === 0 ? nodo.local === raiz : hijos.includes(nodo.local);
    if (nodo.uri !== espacio || nodo.prefix !== '' || profundidad > 1 || !nombreValido) {
      throw danado(parte);
    }
    if (profundidad === 1) {
      const atributos: Record<string, string> = {};
      for (const atributo of Object.values(nodo.attributes)) {
        if (atributo.uri === '') atributos[atributo.local] = atributo.value;
      }
      elementos.push({ nombre: nodo.local, atributos });
    }
    profundidad++;
  });
  parser.on('closetag', () => profundidad--);
  parser.on('text', (texto) => {
    if (texto.trim() !== '') throw danado(parte);
  });
  for (const evento of ['cdata', 'doctype'] as const) {
    parser.on(evento, () => {
      throw danado(parte);
    });
  }
  try {
    parser.write(xml).close();
  } catch (error) {
    if (error instanceof ArchivoInvalidoError) throw error;
    throw danado(parte);
  }
  return elementos;
}

function relaciones(partes: Map<string, Uint8Array>, nombre: string): Elemento[] {
  const datos = partes.get(nombre);
  if (!datos) throw danado('relaciones');
  const lista = leerLista(
    texto(datos),
    RELACIONES,
    'Relationships',
    ['Relationship'],
    'relaciones',
  );
  const ids = new Set<string>();
  for (const { atributos } of lista) {
    const id = atributos['Id'];
    if (!id || ids.has(id) || !atributos['Type'] || atributos['Target'] === undefined) {
      throw danado('relaciones');
    }
    // Ninguna relación del paquete o del libro necesita apuntar fuera del archivo.
    if (atributos['TargetMode'] !== undefined) throw danado('relaciones');
    ids.add(id);
  }
  return lista;
}

/**
 * Revisa que las relaciones y los tipos de contenido lleven a las mismas partes que lee exceljs.
 * Lanza ArchivoInvalidoError si no.
 */
export function revisarPaquete(partes: Map<string, Uint8Array>): void {
  revisarTipos(partes);

  // El libro: una sola relación officeDocument, a xl/workbook.xml.
  const documento = relaciones(partes, '_rels/.rels').filter(({ atributos }) =>
    atributos['Type']!.endsWith('/officeDocument'),
  );
  if (
    documento.length !== 1 ||
    documento[0]!.atributos['Type'] !== `${DOCUMENTO}/officeDocument` ||
    !/^\/?xl\/workbook\.xml$/.test(documento[0]!.atributos['Target']!)
  ) {
    throw danado('relaciones');
  }

  // Las partes del libro, cada una con su nombre fijo.
  const hojas = new Map<string, string>();
  const vistas = new Set<string>();
  const unicas = new Set<string>();
  for (const { atributos } of relaciones(partes, 'xl/_rels/workbook.xml.rels')) {
    const tipo = atributos['Type']!;
    // La ruta absoluta (/xl/worksheets/sheet1.xml, la que escribe openpyxl) es la misma parte.
    const destino = atributos['Target']!.replace(/^\/xl\/(?!\.)/, '');
    const patron = DESTINOS.get(tipo);
    const parte = destino.startsWith('../') ? destino.slice(3) : `xl/${destino}`;
    if (!patron?.test(destino) || !partes.has(parte) || vistas.has(parte)) {
      throw danado('relaciones');
    }
    vistas.add(parte);
    if (UNICAS.has(tipo)) {
      if (unicas.has(tipo)) throw danado('relaciones');
      unicas.add(tipo);
    }
    if (tipo === `${DOCUMENTO}/worksheet`) hojas.set(atributos['Id']!, parte);
  }
  // Toda hoja, los textos y los estilos del archivo están en el libro: exceljs los carga por su
  // nombre, y Excel no lee una parte sin relación.
  for (const nombre of partes.keys()) {
    const seLee = /^xl\/(worksheets\/sheet\d+|sharedStrings|styles)\.xml$/.test(nombre);
    if (seLee && !vistas.has(nombre)) {
      throw danado('relaciones');
    }
  }
  revisarHojasDelLibro(texto(partes.get('xl/workbook.xml')!), hojas);
}

/**
 * Cada `<sheet>` del libro apunta a una hoja con un único atributo de relación, escrito `r:id`
 * (el nombre que busca exceljs), y cada hoja está una sola vez.
 */
function revisarHojasDelLibro(xml: string, hojas: Map<string, string>): void {
  const parser = new SaxesParser({ xmlns: true });
  const usadas = new Set<string>();
  parser.on('opentag', (nodo) => {
    if (nodo.uri !== PRINCIPAL || nodo.local !== 'sheet') return;
    const deRelacion = Object.values(nodo.attributes).filter((a) => a.uri === DOCUMENTO);
    const id = deRelacion[0]?.value;
    if (
      deRelacion.length !== 1 ||
      deRelacion[0]!.name !== 'r:id' ||
      id === undefined ||
      !hojas.has(id) ||
      usadas.has(id)
    ) {
      throw danado('hojas del libro');
    }
    usadas.add(id);
  });
  try {
    parser.write(xml).close();
  } catch (error) {
    if (error instanceof ArchivoInvalidoError) throw error;
    throw danado('XML');
  }
  if (usadas.size !== hojas.size) throw danado('hojas del libro');
}

/**
 * `[Content_Types].xml`: nombres de parte únicos (sin distinguir mayúsculas, como OPC), las partes
 * que se leen con su tipo y ningún otro tipo de libro u hoja.
 */
function revisarTipos(partes: Map<string, Uint8Array>): void {
  const lista = leerLista(
    texto(partes.get('[Content_Types].xml')!),
    TIPOS,
    'Types',
    ['Default', 'Override'],
    'tipos de contenido',
  );
  const nombres = new Map<string, string>();
  for (const { nombre, atributos } of lista) {
    const tipo = atributos['ContentType'] ?? '';
    if (nombre === 'Default') {
      if (TIPO_DE_LIBRO.test(tipo)) throw danado('tipos de contenido');
      continue;
    }
    const parte = atributos['PartName'] ?? '';
    const clave = parte.toLowerCase();
    if (nombres.has(clave)) throw danado('tipos de contenido');
    nombres.set(clave, tipo);
    const patron = PARTES_POR_TIPO.get(tipo);
    if (patron ? !patron.test(parte) : TIPO_DE_LIBRO.test(tipo)) {
      throw danado('tipos de contenido');
    }
  }
  // Cada parte que se lee tiene su tipo declarado.
  for (const nombre of partes.keys()) {
    for (const [tipo, patron] of PARTES_POR_TIPO) {
      if (patron.test(`/${nombre}`) && nombres.get(`/${nombre}`.toLowerCase()) !== tipo) {
        throw danado('tipos de contenido');
      }
    }
  }
}

const decodificador = new TextDecoder();
const texto = (datos: Uint8Array) => decodificador.decode(datos);
