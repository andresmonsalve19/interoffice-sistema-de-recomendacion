/**
 * Revisión de un .xlsx ANTES de entregarlo a exceljs (docs/03 §2, "Archivos maliciosos").
 *
 * exceljs lee el ZIP con JSZip, descomprime todas las partes en memoria y crea un objeto por cada
 * celda de un rango combinado o validado: un archivo pequeño puede agotar la RAM o bloquear el
 * proceso. Por eso aquí:
 *
 * 1. Se lee el ZIP con reglas estrictas (EOCD al final exacto, directorio central coherente,
 *    mismo nombre en el encabezado local, sin ZIP64, cifrado ni campos de ruta alternativos).
 * 2. Cada parte se descomprime DE VERDAD con un tope (`maxOutputLength`) y se comprueban su
 *    tamaño y su CRC32: no se confía en lo que declara el archivo.
 * 3. Solo se aceptan las partes de una lista blanca (sin macros, ActiveX ni objetos OLE).
 * 4. Se cuentan filas, celdas, rangos, elementos XML y texto antes de cargar el libro. Los
 *    atributos se leen con saxes, el mismo parser de exceljs, para ver lo mismo que verá él. El
 *    texto se cuenta por cada celda que lo usa: un texto compartido de 14 MB (20 KB comprimido)
 *    usado en muchas celdas obligaba a los lectores a recorrerlo una vez por celda. Cada celda
 *    se mide como la arma exceljs (todo el texto de sus <v> y <t>, y el número de texto
 *    compartido con parseInt), y los tramos con formato cuentan aunque estén vacíos.
 *    Opcionalmente se rechaza cualquier fórmula, mirando el XML (exceljs la esconde si la celda
 *    además tiene un hipervínculo).
 * 5. Se arma un ZIP nuevo, sin comprimir, solo con las partes revisadas: lo que lee exceljs es
 *    exactamente lo que se validó.
 *
 * Aun así, la importación debe correr en el worker, aislada y con tiempo límite (docs/03).
 */
import { crc32, inflateRawSync } from 'node:zlib';
import { SaxesParser } from 'saxes';

export interface LimitesXlsx {
  /** Tamaño máximo del archivo subido (docs/03: Excel ≤ 10 MB). */
  bytesMaximos: number;
  /** Suma máxima del contenido descomprimido (real, no el declarado). */
  bytesDescomprimidosMaximos: number;
  /** Máximo de partes del ZIP. */
  entradasMaximas: number;
  /** Máximo de hojas, ocultas incluidas (las listas actuales tienen 1). */
  hojasMaximas: number;
  /** Máximo de filas por hoja (docs/03: Excel con límite de filas). */
  filasMaximas: number;
  /** Máximo de celdas en todo el libro, y de textos compartidos. */
  celdasMaximas: number;
  /** Máximo de rangos (celdas combinadas y validaciones) en todo el libro. */
  rangosMaximos: number;
  /** Suma máxima de celdas cubiertas por esos rangos, en todo el libro. */
  celdasEnRangosMaximas: number;
  /** Máximo de elementos XML en todo el libro. */
  elementosXmlMaximos: number;
  /**
   * Máximo de caracteres de texto en las celdas de todo el libro, contando un texto compartido
   * una vez por cada celda que lo usa (es lo que recorren los lectores).
   */
  textoMaximo: number;
  /** Máximo de caracteres de un texto (el de una celda de Excel es 32 767). */
  largoTextoMaximo: number;
}

export interface RevisionXlsx {
  /** Rechazar cualquier celda con fórmula (`<f>`), aunque esté en una hoja oculta. */
  sinFormulas?: boolean;
}

/**
 * Límites técnicos, no de negocio. Referencia: los Excel actuales de listas pesan ~130 KB
 * (~250 KB descomprimidos) y tienen 17–19 partes, ~190 filas y 30 rangos combinados.
 */
export const LIMITES_XLSX: LimitesXlsx = {
  bytesMaximos: 10 * 1024 * 1024,
  bytesDescomprimidosMaximos: 20 * 1024 * 1024,
  entradasMaximas: 100,
  hojasMaximas: 5,
  filasMaximas: 5_000,
  celdasMaximas: 100_000,
  rangosMaximos: 1_000,
  celdasEnRangosMaximas: 100_000,
  elementosXmlMaximos: 1_000_000,
  textoMaximo: 8_000_000,
  largoTextoMaximo: 32_767,
};

export class ArchivoInvalidoError extends Error {
  override readonly name = 'ArchivoInvalidoError';
}

/** Partes permitidas: las que produce Excel en un libro de datos. Distingue mayúsculas. */
const PARTES_PERMITIDAS: readonly RegExp[] = [
  /^\[Content_Types\]\.xml$/,
  /^_rels\/\.rels$/,
  /^docProps\/(app|core|custom)\.xml$/,
  /^docProps\/thumbnail\.(jpeg|jpg|png|emf|wmf)$/,
  /^customXml\/(item|itemProps)\d+\.xml$/,
  /^customXml\/_rels\/item\d+\.xml\.rels$/,
  /^xl\/(workbook|styles|sharedStrings|calcChain|metadata)\.xml$/,
  /^xl\/_rels\/workbook\.xml\.rels$/,
  /^xl\/theme\/theme\d+\.xml$/,
  /^xl\/worksheets\/sheet\d+\.xml$/,
  /^xl\/worksheets\/_rels\/sheet\d+\.xml\.rels$/,
  /^xl\/drawings\/(drawing\d+\.xml|vmlDrawing\d+\.vml)$/,
  /^xl\/drawings\/_rels\/(drawing\d+\.xml|vmlDrawing\d+\.vml)\.rels$/,
  /^xl\/media\/image\d+\.(png|jpeg|jpg|gif|emf|wmf)$/,
  /^xl\/printerSettings\/printerSettings\d+\.bin$/,
  /^xl\/externalLinks\/externalLink\d+\.xml$/,
  /^xl\/externalLinks\/_rels\/externalLink\d+\.xml\.rels$/,
  /^xl\/comments\d+\.xml$/,
  /^xl\/tables\/table\d+\.xml$/,
  /^xl\/persons\/person\.xml$/,
  /^xl\/threadedComments\/threadedComment\d+\.xml$/,
];

const FIRMA_LOCAL = 0x04034b50;
const FIRMA_DIRECTORIO = 0x02014b50;
const FIRMA_EOCD = 0x06054b50;
const FIRMA_ZIP64_LOCALIZADOR = 0x07064b50;
/** Campos extra que cambian la ruta o los tamaños: ZIP64 (0x0001) y Unicode Path (0x7075). */
const EXTRAS_PROHIBIDOS = new Set([0x0001, 0x7075]);

/**
 * Revisa el archivo y devuelve un ZIP nuevo (sin comprimir) con solo las partes revisadas,
 * listo para `workbook.xlsx.load`. Lanza ArchivoInvalidoError si algo no es aceptable.
 */
export function prepararXlsx(
  archivo: Uint8Array,
  limites: LimitesXlsx = LIMITES_XLSX,
  revision: RevisionXlsx = {},
): ArrayBuffer {
  const partes = extraerPartes(archivo, limites);
  revisarPartes(partes, limites, revision);
  quitarNombresDefinidos(partes);
  return armarZip(partes);
}

/** Lee y descomprime las partes del ZIP con las reglas estrictas descritas arriba. */
export function extraerPartes(
  archivo: Uint8Array,
  limites: LimitesXlsx = LIMITES_XLSX,
): Map<string, Uint8Array> {
  if (archivo.byteLength === 0) throw new ArchivoInvalidoError('El archivo está vacío.');
  if (archivo.byteLength > limites.bytesMaximos) {
    throw new ArchivoInvalidoError(
      `El archivo supera el máximo de ${Math.round(limites.bytesMaximos / 1024 / 1024)} MB.`,
    );
  }
  const vista = new DataView(archivo.buffer, archivo.byteOffset, archivo.byteLength);
  if (archivo.byteLength < 22 || vista.getUint32(0, true) !== FIRMA_LOCAL) {
    throw new ArchivoInvalidoError('No es un archivo .xlsx (Excel 2007 o posterior).');
  }

  const eocd = buscarFinDelDirectorio(vista);
  if (eocd < 0) throw danado('ZIP incompleto');
  if (eocd >= 20 && vista.getUint32(eocd - 20, true) === FIRMA_ZIP64_LOCALIZADOR) {
    throw new ArchivoInvalidoError('El archivo .xlsx usa ZIP64, que no se acepta.');
  }
  const entradas = vista.getUint16(eocd + 10, true);
  const tamanoDirectorio = vista.getUint32(eocd + 12, true);
  const inicioDirectorio = vista.getUint32(eocd + 16, true);
  if (
    vista.getUint16(eocd + 4, true) !== 0 ||
    vista.getUint16(eocd + 6, true) !== 0 ||
    vista.getUint16(eocd + 8, true) !== entradas
  ) {
    throw danado('ZIP en varios volúmenes');
  }
  if (inicioDirectorio + tamanoDirectorio !== eocd) throw danado('directorio central');
  if (entradas > limites.entradasMaximas) {
    throw new ArchivoInvalidoError('El archivo .xlsx tiene demasiadas partes internas.');
  }

  const partes = new Map<string, Uint8Array>();
  const vistos = new Set<string>();
  let total = 0;
  let pos = inicioDirectorio;
  for (let i = 0; i < entradas; i++) {
    if (pos + 46 > eocd || vista.getUint32(pos, true) !== FIRMA_DIRECTORIO) {
      throw danado('directorio central');
    }
    const banderas = vista.getUint16(pos + 8, true);
    const metodo = vista.getUint16(pos + 10, true);
    const crc = vista.getUint32(pos + 16, true);
    const comprimido = vista.getUint32(pos + 20, true);
    const descomprimido = vista.getUint32(pos + 24, true);
    const largoNombre = vista.getUint16(pos + 28, true);
    const largoExtra = vista.getUint16(pos + 30, true);
    const largoComentario = vista.getUint16(pos + 32, true);
    const local = vista.getUint32(pos + 42, true);
    const finNombre = pos + 46 + largoNombre;
    const siguiente = finNombre + largoExtra + largoComentario;
    if (siguiente > eocd) throw danado('directorio central');

    // Bits 0 y 6: cifrado.
    if (banderas & 0x41) {
      throw new ArchivoInvalidoError('El archivo está protegido con contraseña: no se acepta.');
    }
    if (metodo !== 0 && metodo !== 8) throw danado('compresión no soportada');
    if (vista.getUint16(pos + 34, true) !== 0) throw danado('ZIP en varios volúmenes');
    revisarExtras(vista, finNombre, largoExtra);

    const bytesNombre = archivo.subarray(pos + 46, finNombre);
    const nombre = nombreSeguro(bytesNombre);
    const clave = nombre.toLowerCase();
    if (vistos.has(clave)) throw danado(`parte repetida: ${mostrarParte(nombre)}`);
    vistos.add(clave);
    // Algunas herramientas (no Excel) guardan carpetas como entradas vacías: se aceptan y se omiten.
    const carpeta = nombre.endsWith('/');
    if (carpeta && (comprimido !== 0 || descomprimido !== 0)) throw danado('carpeta con datos');
    if (!carpeta && !PARTES_PERMITIDAS.some((p) => p.test(nombre))) {
      throw new ArchivoInvalidoError(
        `El archivo tiene una parte que no se acepta (${mostrarParte(nombre)}): guárdelo como ` +
          '"Libro de Excel (.xlsx)", sin macros ni objetos incrustados.',
      );
    }

    total += descomprimido;
    if (total > limites.bytesDescomprimidosMaximos) {
      throw new ArchivoInvalidoError(
        'El contenido del archivo es demasiado grande al descomprimirlo.',
      );
    }

    // Encabezado local: mismo método y mismo nombre que el directorio central.
    if (local + 30 > inicioDirectorio || vista.getUint32(local, true) !== FIRMA_LOCAL) {
      throw danado('encabezado local');
    }
    const largoNombreLocal = vista.getUint16(local + 26, true);
    const largoExtraLocal = vista.getUint16(local + 28, true);
    if (vista.getUint16(local + 8, true) !== metodo || largoNombreLocal !== largoNombre) {
      throw danado('encabezado local');
    }
    if (!iguales(archivo.subarray(local + 30, local + 30 + largoNombre), bytesNombre)) {
      throw danado('encabezado local');
    }
    revisarExtras(vista, local + 30 + largoNombre, largoExtraLocal);
    const inicioDatos = local + 30 + largoNombre + largoExtraLocal;
    if (inicioDatos + comprimido > inicioDirectorio) throw danado('datos fuera de rango');

    const datos = descomprimir(
      archivo.subarray(inicioDatos, inicioDatos + comprimido),
      metodo,
      descomprimido,
    );
    if (datos.byteLength !== descomprimido || crc32(datos) >>> 0 !== crc) {
      throw danado(`contenido de ${mostrarParte(nombre)}`);
    }
    if (!carpeta) partes.set(nombre, datos);
    pos = siguiente;
  }
  if (pos !== eocd) throw danado('directorio central');
  return partes;
}

/** Lo que exceljs crearía al cargar el libro entero, también las hojas ocultas. */
interface Presupuesto {
  elementos: number;
  celdas: number;
  rangos: number;
  celdasEnRangos: number;
  /** Caracteres de texto de las celdas (cada uso de un texto compartido cuenta). */
  texto: number;
}

const TEXTOS_COMPARTIDOS = 'xl/sharedStrings.xml';

const ES_HOJA = /^xl\/worksheets\/sheet\d+\.xml$/;

/**
 * Revisa que sea un libro de Excel sin macros y mide lo que le costaría a exceljs cargarlo:
 * hojas, filas, celdas, textos, rangos (cada celda de un rango combinado o validado se vuelve un
 * objeto) y elementos XML. Los topes son del libro entero: exceljs carga todas las hojas, también
 * las ocultas, antes de que el parser elija la visible.
 */
export function revisarPartes(
  partes: Map<string, Uint8Array>,
  limites: LimitesXlsx,
  revision: RevisionXlsx = {},
): void {
  const tipos = partes.get('[Content_Types].xml');
  if (!tipos || !partes.has('xl/workbook.xml')) {
    throw new ArchivoInvalidoError('El archivo no es un libro de Excel (.xlsx).');
  }
  if (/macroEnabled|vbaProject|activeX|oleObject/i.test(texto(tipos))) {
    throw new ArchivoInvalidoError('El archivo tiene macros o controles ActiveX: no se acepta.');
  }
  const hojas = [...partes.keys()].filter((nombre) => ES_HOJA.test(nombre)).length;
  if (hojas > limites.hojasMaximas) {
    throw new ArchivoInvalidoError(`El libro tiene más de ${limites.hojasMaximas} hojas.`);
  }

  const presupuesto: Presupuesto = {
    elementos: 0,
    celdas: 0,
    rangos: 0,
    celdasEnRangos: 0,
    texto: 0,
  };
  // Los textos compartidos primero: las hojas los usan por número.
  const costos = partes.has(TEXTOS_COMPARTIDOS)
    ? revisarTextosCompartidos(texto(partes.get(TEXTOS_COMPARTIDOS)!), limites, presupuesto)
    : [];
  for (const [nombre, datos] of partes) {
    if (!/\.(xml|rels|vml)$/.test(nombre) || nombre === TEXTOS_COMPARTIDOS) continue;
    const xml = texto(datos);
    if (ES_HOJA.test(nombre)) {
      revisarHoja(xml, limites, presupuesto, costos, revision);
      continue;
    }
    recorrerEtiquetas(xml, () => contarElemento(presupuesto, limites));
  }
}

/**
 * Tramos con formato (`<r>`, `<rPh>`) de un texto. Excel usa pocos; leer un texto con formato
 * recorre cada tramo, y miles de tramos vacíos costaban sin sumar caracteres.
 */
const TRAMOS_MAXIMOS = 256;

/**
 * Dónde puede ir cada elemento de un texto (ECMA-376 `CT_Rst`), en `sharedStrings.xml` y dentro
 * de `<is>`. exceljs no valida la estructura: un `<t>` o un `<si>` fuera de lugar corre los
 * textos o junta valores, y lo que se importa deja de ser lo que muestra Excel.
 */
/** Hijos permitidos de cada elemento de texto (`t` no tiene hijos). */
const HIJOS_TEXTO: Record<string, readonly string[]> = {
  si: ['t', 'r', 'rPh', 'phoneticPr'],
  is: ['t', 'r', 'rPh', 'phoneticPr'],
  r: ['rPr', 't'],
  rPh: ['t'],
  t: [],
};

/**
 * Costo de leer cada texto compartido (`<si>`), en orden: sus caracteres más sus tramos. Cada
 * texto tiene ≤ largoTextoMaximo caracteres y ≤ TRAMOS_MAXIMOS tramos, y la estructura de ECMA-376:
 * `<si>` solo bajo `<sst>`, texto solo dentro de `<t>`.
 */
function revisarTextosCompartidos(
  xml: string,
  limites: LimitesXlsx,
  presupuesto: Presupuesto,
): number[] {
  const costos: number[] = [];
  const pila: string[] = [];
  let caracteres = 0;
  let tramos = 0;
  recorrerEtiquetas(
    xml,
    (etiqueta) => {
      contarElemento(presupuesto, limites);
      const padre = pila.at(-1);
      const valido =
        padre === undefined
          ? etiqueta === 'sst'
          : padre === 'sst'
            ? etiqueta === 'si' || etiqueta === 'extLst'
            : hijoDeTextoValido(padre, etiqueta);
      if (!valido) {
        throw danado('textos compartidos');
      }
      pila.push(etiqueta);
      if (etiqueta === 'si') {
        if (costos.push(0) > limites.celdasMaximas) throw demasiado('textos');
        caracteres = 0;
        tramos = 0;
      } else if (etiqueta === 'r' || etiqueta === 'rPh') {
        if (++tramos > TRAMOS_MAXIMOS) throw demasiado('texto con formato');
        costos[costos.length - 1]! += 1;
      }
    },
    {
      alTexto: (t) => {
        if (pila.at(-1) !== 't') {
          if (t.trim() !== '' && pila.length > 0) throw danado('textos compartidos');
          return;
        }
        caracteres += t.length;
        if (caracteres > limites.largoTextoMaximo) throw textoLargo(limites);
        costos[costos.length - 1]! += t.length;
      },
      alCerrar: () => {
        pila.pop();
      },
    },
  );
  return costos;
}

/** Elementos que exceljs toma como parte de un texto o del valor de una celda, en cualquier nivel. */
const ELEMENTOS_DE_VALOR = new Set([
  'sst',
  'si',
  'is',
  't',
  'r',
  'rPh',
  'phoneticPr',
  'rPr',
  'c',
  'f',
  'v',
  'row',
]);

/**
 * `hijo` puede ir dentro de `padre`, que es un elemento de texto (`si`, `is`, `r`, `rPh`, `t`) o
 * algo anidado en uno (`rPr`, `phoneticPr`, `extLst`). Dentro de estos últimos no puede
 * aparecer ningún elemento de valor: exceljs lo leería igual.
 */
function hijoDeTextoValido(padre: string, hijo: string): boolean {
  const permitidos = HIJOS_TEXTO[padre];
  return permitidos ? permitidos.includes(hijo) : !ELEMENTOS_DE_VALOR.has(hijo);
}

/** Suma al presupuesto de texto del libro lo que costará leer una celda. */
function sumarTexto(costo: number, limites: LimitesXlsx, presupuesto: Presupuesto): void {
  presupuesto.texto += costo;
  if (presupuesto.texto > limites.textoMaximo) throw demasiado('texto');
}

function contarElemento(presupuesto: Presupuesto, limites: LimitesXlsx): void {
  if (++presupuesto.elementos > limites.elementosXmlMaximos) throw demasiado('contenido');
}

/**
 * Quita los nombres definidos (incluidas las áreas de impresión) de xl/workbook.xml: el parser no
 * los usa y exceljs crea un objeto por cada celda de su rango, así que uno de toda la hoja agota la
 * memoria.
 */
function quitarNombresDefinidos(partes: Map<string, Uint8Array>): void {
  const original = texto(partes.get('xl/workbook.xml')!);
  const limpio = original.replace(
    /<((?:[\w.-]+:)?)definedNames\b[^>]*?(?:\/>|>[\s\S]*?<\/\1definedNames\s*>)/g,
    '',
  );
  // Comprueba con el parser de exceljs que no quedó ninguno (p. ej. escondido tras un comentario).
  recorrerEtiquetas(limpio, (nombre) => {
    if (nombre === 'definedName' || nombre === 'definedNames') throw danado('nombres definidos');
  });
  if (limpio !== original) partes.set('xl/workbook.xml', new TextEncoder().encode(limpio));
}

/** Columna más alta de Excel (XFD). */
const COLUMNA_MAXIMA = 16_384;

/** La celda abierta, medida como la arma exceljs (cell-xform.js). */
interface CeldaAbierta {
  /** Atributo `t`: "s" = el valor es el número de un texto compartido. */
  tipo: string | undefined;
  referencia: string | undefined;
  /** Texto de su `<v>` y de los `<t>` de su `<is>`. */
  texto: string;
  tramos: number;
  formula: boolean;
  /** Tiene `<v>`. */
  valor: boolean;
  /** Posición (ORDEN_CELDA) del último hijo directo: f, v, is y extLst van en ese orden. */
  ultimoHijo: number;
}

/** Hijos de `<c>` (ECMA-376 `CT_Cell`), en orden y como mucho uno de cada uno. */
const ORDEN_CELDA: Record<string, number> = { f: 0, v: 1, is: 2, extLst: 3 };

function revisarHoja(
  xml: string,
  limites: LimitesXlsx,
  presupuesto: Presupuesto,
  costos: readonly number[],
  revision: RevisionXlsx,
): void {
  // Los atributos se leen con saxes, el mismo parser de exceljs. Con una regex, un atributo
  // escondido en el valor de otro (x=' ref="A1"' ref="A1:XFD1048576") engañaba la revisión.
  let filas = 0;
  let celda: CeldaAbierta | null = null;
  /** Elementos abiertos desde <sheetData> (vacía fuera de los datos). */
  const pila: string[] = [];
  let enDatos = false;
  recorrerEtiquetas(
    xml,
    (nombre, atributos) => {
      contarElemento(presupuesto, limites);
      if (enDatos) {
        revisarEstructura(nombre, pila.at(-1) ?? 'sheetData', celda);
        pila.push(nombre);
      }
      switch (nombre) {
        case 'sheetData':
          if (enDatos) throw danado('datos de la hoja');
          enDatos = true;
          break;
        case 'sheetFormatPr':
          // Filas o columnas ocultas por defecto: Excel no muestra lo que se importaría.
          if (/^(1|true)$/.test(atributos['zeroHeight'] ?? '')) throw ocultasPorDefecto();
          if (Number(atributos['defaultColWidth'] ?? 1) < 1) throw ocultasPorDefecto();
          break;
        case 'c':
          if (++presupuesto.celdas > limites.celdasMaximas) throw demasiado('celdas');
          celda = {
            tipo: atributos['t'],
            referencia: atributos['r'],
            texto: '',
            tramos: 0,
            formula: false,
            valor: false,
            ultimoHijo: -1,
          };
          break;
        case 'v':
          if (celda) celda.valor = true;
          break;
        case 'r':
        case 'rPh':
          if (celda && ++celda.tramos > TRAMOS_MAXIMOS) throw demasiado('texto con formato');
          break;
        case 'f':
          if (!celda) break;
          celda.formula = true;
          if (revision.sinFormulas) throw conFormula(celda.referencia);
          break;
        case 'row': {
          if (++filas > limites.filasMaximas) throw demasiadasFilas(limites);
          // exceljs crea la fila r aunque esté vacía.
          const r = atributos['r'];
          if (r === undefined) break;
          if (!/^\d{1,7}$/.test(r)) throw danado('número de fila');
          if (Number(r) > limites.filasMaximas) throw demasiadasFilas(limites);
          break;
        }
        case 'col': {
          // exceljs crea un objeto por cada número de columna hasta `max`, sin tope.
          const min = numeroColumna(atributos['min']);
          const max = numeroColumna(atributos['max']);
          if (min === null || max === null || min > max) throw danado('ancho de columnas');
          break;
        }
        case 'mergeCell':
          agregarRango(atributos['ref'] ?? '', limites, presupuesto);
          break;
        case 'dataValidation': {
          // (La selección y el formato condicional también tienen sqref, pero exceljs no los expande.)
          const sqref = atributos['sqref'];
          if (sqref === undefined) throw danado('validación de datos');
          for (const rango of sqref.trim().split(/\s+/)) agregarRango(rango, limites, presupuesto);
          break;
        }
      }
    },
    {
      alTexto: (t) => {
        if (!enDatos) return;
        const abierto = pila.at(-1);
        if (abierto === 'v' || abierto === 't') {
          if (!celda) return;
          celda.texto += t;
          // El tope es de la celda entera, no de cada <t>: exceljs junta todos sus tramos.
          if (celda.texto.length > limites.largoTextoMaximo) throw textoLargo(limites);
        } else if (abierto !== 'f' && t.trim() !== '') {
          // Texto suelto en <c>, <row> o <is>: exceljs lo pegaría al valor anterior.
          throw danado('celda');
        }
      },
      alCerrar: (nombre) => {
        if (nombre === 'sheetData') {
          enDatos = false;
          return;
        }
        if (enDatos) pila.pop();
        if (nombre !== 'c' || !celda) return;
        sumarTexto(costoDeCelda(celda, costos), limites, presupuesto);
        celda = null;
      },
    },
  );
}

/**
 * Cada elemento dentro de `<sheetData>` en su lugar (ECMA-376): filas, celdas y, en la celda,
 * `f?`, `v?`, `is?` en orden; `<is>` solo con `t="inlineStr"` y sin `<v>`. Si no, exceljs
 * junta textos de distintos elementos (p. ej. `<v>12</v><is><t>0</t></is>` = texto compartido
 * 120) y lo importado no es lo que muestra Excel.
 */
function revisarEstructura(nombre: string, padre: string, celda: CeldaAbierta | null): void {
  let valido: boolean;
  if (padre === 'sheetData') valido = nombre === 'row';
  else if (padre === 'row') valido = nombre === 'c' || nombre === 'extLst';
  else if (padre === 'c' && celda) {
    const orden = ORDEN_CELDA[nombre];
    valido =
      orden !== undefined &&
      orden > celda.ultimoHijo &&
      (nombre !== 'is' || celda.tipo === 'inlineStr') &&
      (nombre !== 'v' || celda.tipo !== 'inlineStr');
    if (valido) celda.ultimoHijo = orden!;
  } else if (padre === 'v' || padre === 'f') valido = false;
  else valido = hijoDeTextoValido(padre, nombre);
  if (!valido) throw danado('celda');
}

/**
 * Lo que costará leer la celda. Una celda de texto compartido (`t="s"`, sin fórmula) vale lo que
 * su texto: su único `<v>` debe ser el número limpio de un texto que exista.
 */
function costoDeCelda(celda: CeldaAbierta, costos: readonly number[]): number {
  if (celda.tipo !== 's' || celda.formula || !celda.valor) {
    return celda.texto.length + celda.tramos;
  }
  const indice = /^\d{1,7}$/.test(celda.texto) ? Number(celda.texto) : NaN;
  if (!(indice < costos.length)) throw danado('número de texto compartido');
  return costos[indice]!;
}

/** Un rango que exceljs expandirá celda por celda (combinación o validación de datos). */
function agregarRango(rango: string, limites: LimitesXlsx, presupuesto: Presupuesto): void {
  if (++presupuesto.rangos > limites.rangosMaximos) throw demasiado('celdas combinadas');
  const r = areaDeRango(rango);
  // Sin repetir el rango: es texto del archivo.
  if (r === null) throw danado('rango de celdas');
  if (r.filaHasta > limites.filasMaximas) {
    throw new ArchivoInvalidoError(
      `Hay celdas combinadas o con validación de datos más allá de la fila ${limites.filasMaximas}.`,
    );
  }
  presupuesto.celdasEnRangos += r.area;
  if (presupuesto.celdasEnRangos > limites.celdasEnRangosMaximas) {
    throw demasiado('celdas combinadas');
  }
}

/** "1".."16384" → número; cualquier otra cosa (vacío, signos, ceros a la izquierda raros) → null. */
function numeroColumna(valor: string | undefined): number | null {
  if (valor === undefined || !/^\d{1,5}$/.test(valor)) return null;
  const n = Number(valor);
  return n >= 1 && n <= COLUMNA_MAXIMA ? n : null;
}

/**
 * Recorre las etiquetas de apertura con saxes, como lo hará exceljs (sin espacios de nombres: el
 * nombre llega con prefijo, y aquí se compara sin él para no dejar pasar `x:mergeCell`).
 * Si el XML está mal formado, exceljs también fallaría: se rechaza.
 */
function recorrerEtiquetas(
  xml: string,
  alAbrir: (nombre: string, atributos: Record<string, string>) => void,
  eventos: { alTexto?: (texto: string) => void; alCerrar?: (nombre: string) => void } = {},
): void {
  const sinPrefijo = (nombre: string) => nombre.slice(nombre.indexOf(':') + 1);
  const parser = new SaxesParser();
  parser.on('opentag', (nodo) => {
    alAbrir(sinPrefijo(nodo.name), nodo.attributes);
  });
  const { alTexto, alCerrar } = eventos;
  if (alTexto) {
    parser.on('text', alTexto);
    parser.on('cdata', alTexto);
  }
  if (alCerrar) parser.on('closetag', (nodo) => alCerrar(sinPrefijo(nodo.name)));
  try {
    parser.write(xml).close();
  } catch (error) {
    if (error instanceof ArchivoInvalidoError) throw error;
    throw new ArchivoInvalidoError('El archivo .xlsx está dañado o no es válido (XML).', {
      cause: error,
    });
  }
}

/** "B3:D5" → área 9; "E7" → área 1; null si no es un rango de celdas (p. ej. "A:A"). */
function areaDeRango(rango: string): { area: number; filaHasta: number } | null {
  const m = /^\$?([A-Z]{1,3})\$?(\d{1,7})(?::\$?([A-Z]{1,3})\$?(\d{1,7}))?$/i.exec(rango);
  if (!m) return null;
  const c1 = columna(m[1]!);
  const f1 = Number(m[2]);
  const c2 = m[3] ? columna(m[3]) : c1;
  const f2 = m[4] ? Number(m[4]) : f1;
  if (f1 < 1 || f2 < 1) return null;
  return {
    area: (Math.abs(f2 - f1) + 1) * (Math.abs(c2 - c1) + 1),
    filaHasta: Math.max(f1, f2),
  };
}

function columna(letras: string): number {
  let n = 0;
  for (const l of letras.toUpperCase()) n = n * 26 + (l.charCodeAt(0) - 64);
  return n;
}

/** ZIP sin comprimir (método 0) con las partes dadas, en el mismo orden. */
export function armarZip(partes: Map<string, Uint8Array>): ArrayBuffer {
  const codificador = new TextEncoder();
  const items = [...partes].map(([nombre, datos]) => ({
    nombre: codificador.encode(nombre),
    datos,
    crc: crc32(datos) >>> 0,
  }));
  const tamanoLocales = items.reduce((s, i) => s + 30 + i.nombre.length + i.datos.length, 0);
  const tamanoDirectorio = items.reduce((s, i) => s + 46 + i.nombre.length, 0);
  const salida = new Uint8Array(tamanoLocales + tamanoDirectorio + 22);
  const v = new DataView(salida.buffer);

  let pos = 0;
  const posiciones: number[] = [];
  for (const i of items) {
    posiciones.push(pos);
    v.setUint32(pos, FIRMA_LOCAL, true);
    v.setUint16(pos + 4, 20, true);
    v.setUint32(pos + 14, i.crc, true);
    v.setUint32(pos + 18, i.datos.length, true);
    v.setUint32(pos + 22, i.datos.length, true);
    v.setUint16(pos + 26, i.nombre.length, true);
    salida.set(i.nombre, pos + 30);
    salida.set(i.datos, pos + 30 + i.nombre.length);
    pos += 30 + i.nombre.length + i.datos.length;
  }
  items.forEach((i, n) => {
    v.setUint32(pos, FIRMA_DIRECTORIO, true);
    v.setUint16(pos + 4, 20, true);
    v.setUint16(pos + 6, 20, true);
    v.setUint32(pos + 16, i.crc, true);
    v.setUint32(pos + 20, i.datos.length, true);
    v.setUint32(pos + 24, i.datos.length, true);
    v.setUint16(pos + 28, i.nombre.length, true);
    v.setUint32(pos + 42, posiciones[n]!, true);
    salida.set(i.nombre, pos + 46);
    pos += 46 + i.nombre.length;
  });
  v.setUint32(pos, FIRMA_EOCD, true);
  v.setUint16(pos + 8, items.length, true);
  v.setUint16(pos + 10, items.length, true);
  v.setUint32(pos + 12, tamanoDirectorio, true);
  v.setUint32(pos + 16, tamanoLocales, true);
  return salida.buffer;
}

/**
 * Registro "End of Central Directory": debe cerrar el archivo exactamente (con su comentario).
 * Así no se acepta un EOCD falso escondido en el comentario ni bytes de más al final.
 */
function buscarFinDelDirectorio(vista: DataView): number {
  const minimo = Math.max(0, vista.byteLength - 22 - 0xffff);
  for (let i = vista.byteLength - 22; i >= minimo; i--) {
    if (
      vista.getUint32(i, true) === FIRMA_EOCD &&
      i + 22 + vista.getUint16(i + 20, true) === vista.byteLength
    ) {
      return i;
    }
  }
  return -1;
}

function revisarExtras(vista: DataView, inicio: number, largo: number): void {
  const fin = inicio + largo;
  let p = inicio;
  while (p + 4 <= fin) {
    if (EXTRAS_PROHIBIDOS.has(vista.getUint16(p, true))) throw danado('campo extra no permitido');
    p += 4 + vista.getUint16(p + 2, true);
  }
  if (p !== fin) throw danado('campo extra');
}

/** Nombre ASCII visible y relativo, sin "\\" ni segmentos vacíos, "." o ".." (carpetas: "x/"). */
function nombreSeguro(bytes: Uint8Array): string {
  if (bytes.length === 0 || bytes.some((b) => b < 0x20 || b > 0x7e)) {
    throw danado('nombre de parte');
  }
  const nombre = String.fromCharCode(...bytes);
  const segmentos = nombre.replace(/\/$/, '').split('/');
  if (nombre.includes('\\') || segmentos.some((s) => s === '' || s === '.' || s === '..')) {
    throw danado('nombre de parte');
  }
  return nombre;
}

function descomprimir(datos: Uint8Array, metodo: number, tamano: number): Uint8Array {
  if (metodo === 0) return datos;
  try {
    // El tope corta la descompresión apenas pasa del tamaño declarado (bombas ZIP).
    const salida = inflateRawSync(datos, { maxOutputLength: Math.max(1, tamano) });
    return new Uint8Array(salida.buffer, salida.byteOffset, salida.byteLength);
  } catch {
    throw danado('contenido comprimido');
  }
}

function iguales(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

const decodificador = new TextDecoder();
const texto = (datos: Uint8Array) => decodificador.decode(datos);

/** El nombre de una parte lo escribe quien arma el archivo: solo se repite si es corto y normal. */
const mostrarParte = (nombre: string) =>
  /^[\w./[\]-]{1,64}$/.test(nombre) ? nombre : 'con un nombre no válido';

const danado = (detalle: string) =>
  new ArchivoInvalidoError(`El archivo .xlsx está dañado o no es válido (${detalle}).`);

const demasiado = (que: string) =>
  new ArchivoInvalidoError(`El archivo tiene demasiado contenido (${que}) para importarlo.`);

const textoLargo = (limites: LimitesXlsx) =>
  new ArchivoInvalidoError(
    `Hay una celda con más de ${limites.largoTextoMaximo} caracteres (el máximo de Excel).`,
  );

/** La referencia solo se repite si es una dirección de celda (es texto del archivo). */
const conFormula = (referencia: string | undefined) =>
  new ArchivoInvalidoError(
    `${referencia && /^[A-Z]{1,3}\d{1,7}$/.test(referencia) ? `La celda ${referencia}` : 'Una celda'} ` +
      'tiene una fórmula: copie los datos y péguelos como solo valores.',
  );

const ocultasPorDefecto = () =>
  new ArchivoInvalidoError(
    'Una hoja tiene las filas o columnas ocultas por defecto: muéstrelas y guarde el archivo.',
  );

const demasiadasFilas = (limites: LimitesXlsx) =>
  new ArchivoInvalidoError(`La hoja tiene más de ${limites.filasMaximas} filas.`);
