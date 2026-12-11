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
 * 5. exceljs no valida el XML y lo lee distinto que Excel (nombres sin espacios de nombres,
 *    CDATA descartado, el último elemento repetido gana, cualquier tipo de celda es un número).
 *    Para que lo importado sea lo que Excel muestra, el libro, las hojas, los textos y los
 *    estilos deben tener la estructura de ECMA-376 que Excel escribe; si no, se rechazan. Lo
 *    mismo las relaciones y los tipos de contenido (paquete.ts): Excel abre las partes por ellos y
 *    exceljs por su nombre fijo. Los estilos: el Normal es General (exceljs no lo lee) y cada
 *    formato es uno que exceljs conoce.
 * 6. Se arma un ZIP nuevo, sin comprimir, solo con las partes revisadas.
 *
 * Aun así, la importación debe correr en el worker, aislada y con tiempo límite (docs/03).
 */
import { crc32, inflateRawSync } from 'node:zlib';
import { SaxesParser } from 'saxes';
import { ArchivoInvalidoError, danado } from './errores.js';
import { revisarPaquete } from './paquete.js';

export { ArchivoInvalidoError } from './errores.js';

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
  revisarPaquete(partes);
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
const ESTILOS = 'xl/styles.xml';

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
  // Y los estilos: las celdas los usan por número.
  const estilos = partes.has(ESTILOS)
    ? revisarEstilos(texto(partes.get(ESTILOS)!), limites, presupuesto)
    : null;
  for (const [nombre, datos] of partes) {
    if (!/\.(xml|rels|vml)$/.test(nombre) || nombre === TEXTOS_COMPARTIDOS || nombre === ESTILOS) {
      continue;
    }
    const xml = texto(datos);
    if (ES_HOJA.test(nombre)) {
      revisarHoja(xml, limites, presupuesto, { costos, estilos }, revision);
      continue;
    }
    const ubicaciones = UBICACIONES[nombre];
    if (ubicaciones) {
      revisarUbicaciones(xml, ubicaciones, limites, presupuesto);
      continue;
    }
    recorrerEtiquetas(xml, () => contarElemento(presupuesto, limites));
  }
}

/**
 * Dónde va cada elemento que exceljs lee de una parte. exceljs busca esos nombres a cualquier
 * profundidad (dentro de un elemento que no conoce, p. ej. un `<ext>`, también) y se queda con el
 * último; Excel solo los lee en su lugar. Por eso cada uno debe estar bajo su padre y, si se marca,
 * una sola vez.
 */
interface Ubicaciones {
  raiz: string;
  padres: Record<string, readonly string[]>;
  unicos: ReadonlySet<string>;
  /** Revisión de los atributos de un elemento (lanza si no se aceptan). */
  atributos?: (nombre: string, atributos: Record<string, string>) => void;
}

const UBICACIONES_HOJA: Ubicaciones = {
  raiz: 'worksheet',
  padres: {
    sheetData: ['worksheet'],
    sheetFormatPr: ['worksheet'],
    cols: ['worksheet'],
    col: ['cols'],
    mergeCells: ['worksheet'],
    mergeCell: ['mergeCells'],
    dataValidations: ['worksheet'],
    dataValidation: ['dataValidations'],
    hyperlinks: ['worksheet'],
    hyperlink: ['hyperlinks'],
    row: ['sheetData'],
    c: ['row'],
  },
  unicos: new Set([
    'sheetData',
    'sheetFormatPr',
    'cols',
    'mergeCells',
    'dataValidations',
    'hyperlinks',
  ]),
};

const UBICACIONES: Record<string, Ubicaciones> = {
  'xl/workbook.xml': {
    raiz: 'workbook',
    // exceljs toma el último <workbookPr> a cualquier profundidad (también dentro de un <ext>), y
    // Excel solo el de <workbook>: con uno escondido, las fechas se desfasaban 4 años.
    padres: { sheets: ['workbook'], sheet: ['sheets'], workbookPr: ['workbook'] },
    unicos: new Set(['sheets', 'workbookPr']),
    atributos: (nombre, atributos) => {
      // Sistema de fechas 1904: exceljs solo entiende date1904="1" y Excel también "true", así
      // que una fecha se veía en un año y se importaba en otro (auditoría de la 2.5). Ningún
      // Excel actual lo usa por defecto.
      const date1904 = atributos['date1904'];
      if (nombre === 'workbookPr' && date1904 !== undefined && !/^(0|false)$/.test(date1904)) {
        throw new ArchivoInvalidoError(
          'El libro usa el sistema de fechas de 1904: guárdelo con el sistema de 1900 ' +
            '(el de Excel por defecto) y revise las fechas.',
        );
      }
    },
  },
};

const UBICACIONES_ESTILOS: Ubicaciones = {
  raiz: 'styleSheet',
  padres: {
    numFmts: ['styleSheet'],
    numFmt: ['numFmts', 'dxf'],
    cellXfs: ['styleSheet'],
    cellStyleXfs: ['styleSheet'],
    // exceljs empieza un estilo nuevo con cada <xf>, también uno escondido en el <ext> de otro.
    xf: ['cellXfs', 'cellStyleXfs'],
    dxfs: ['styleSheet'],
    dxf: ['dxfs'],
  },
  unicos: new Set(['numFmts', 'cellXfs', 'cellStyleXfs', 'dxfs']),
};

/**
 * Formatos integrados que exceljs conoce (defaultnumformats.js). Con otro número que no esté
 * en `<numFmts>`, exceljs no ve formato (General) y Excel sí muestra uno.
 */
const FORMATOS_INTEGRADOS = new Set(
  [
    ...[0, 1, 2, 3, 4],
    ...Array.from({ length: 14 }, (_, i) => 9 + i),
    ...[37, 38, 39, 40, 45, 46, 47, 48, 49],
  ].map(String),
);

/**
 * Un número sin ceros a la izquierda. exceljs y Excel leen "0164" como 164: con números escritos
 * distinto, dos formatos repetidos parecían distintos.
 */
const ENTERO = /^(?:0|[1-9]\d{0,4})$/;

/** Un estilo de celda (`<xf>` de `cellXfs` o `cellStyleXfs`). */
interface Estilo {
  formato: string;
  base: string;
  aplicaFormato: boolean;
}

/**
 * Revisa `styles.xml` y devuelve cuántos estilos de celda tiene. El formato de número es lo que
 * Excel muestra, así que debe ser el mismo que ve exceljs:
 * - El estilo 0 (el de las celdas sin `s`, el "Normal") es General: exceljs no lo lee
 *   (`styleId && ...`), y con "Normal" cambiado a `"250.000"` se veía $250.000 y se importaba 1.
 * - Cada formato es uno integrado que exceljs conoce o uno de `<numFmts>`, sin números
 *   repetidos (exceljs se queda con el último).
 * - Si un estilo de celda cambia el formato de su estilo base, lo dice (`applyNumberFormat`):
 *   si no, Excel podría mostrar el del estilo base.
 */
function revisarEstilos(xml: string, limites: LimitesXlsx, presupuesto: Presupuesto): number {
  const ubicacion = revisorDeUbicaciones(UBICACIONES_ESTILOS);
  const pila: string[] = [];
  const definidos = new Set<string>();
  const base: Estilo[] = [];
  const celdas: Estilo[] = [];
  recorrerEtiquetas(
    xml,
    (nombre, atributos) => {
      contarElemento(presupuesto, limites);
      const padre = pila.at(-1);
      ubicacion(nombre, padre);
      pila.push(nombre);
      if (nombre === 'numFmt' && padre === 'numFmts') {
        // Un número integrado no se redefine (exceljs nunca ve formato en el 0).
        const id = atributos['numFmtId'] ?? '';
        if (!ENTERO.test(id) || definidos.has(id) || FORMATOS_INTEGRADOS.has(id)) {
          throw danado('estilos');
        }
        // exceljs quita las \ del código: \0 o \. (texto que se ve) quedarían como 0 o punto
        // decimal, y #,##0\.\0\0\0 mostraba 250.000 sobre un precio de 250. Solo se aceptan
        // escapados los que se ven igual con o sin \ (Excel escribe \  y \- en contabilidad).
        if (/\\[^ $\-/:()]/.test(atributos['formatCode'] ?? '')) throw danado('estilos');
        // exceljs da el mismo texto para el integrado 14 (fecha corta regional) y para un formato
        // propio "mm-dd-yy", que Excel muestra 02-01-27: el lector no los distinguiría.
        // Sin las \ (exceljs las quita): "mm\-dd\-yy" también llegaba como el integrado.
        const codigo = (atributos['formatCode'] ?? '').replace(/\\(.)/g, '$1');
        if (/^mm-dd-yy$/i.test(codigo)) throw danado('estilos');
        definidos.add(id);
      } else if (nombre === 'xf') {
        // Excel siempre escribe el formato de cada estilo.
        const formato = atributos['numFmtId'];
        if (formato === undefined) throw danado('estilos');
        (padre === 'cellXfs' ? celdas : base).push({
          formato,
          base: atributos['xfId'] ?? '0',
          aplicaFormato: /^(1|true)$/.test(atributos['applyNumberFormat'] ?? ''),
        });
      }
    },
    { alCerrar: () => pila.pop(), principal: true },
  );
  const normal = celdas[0];
  if (normal && (normal.formato !== '0' || (base[Number(normal.base)]?.formato ?? '0') !== '0')) {
    throw new ArchivoInvalidoError(
      'El estilo Normal del libro tiene un formato de número: devuélvalo a General.',
    );
  }
  const formatoValido = (formato: string) =>
    ENTERO.test(formato) && (FORMATOS_INTEGRADOS.has(formato) || definidos.has(formato));
  if (!base.every((e) => formatoValido(e.formato))) throw danado('estilos');
  for (const estilo of celdas) {
    const deBase = ENTERO.test(estilo.base) ? base[Number(estilo.base)] : undefined;
    if (!formatoValido(estilo.formato) || !ENTERO.test(estilo.base)) throw danado('estilos');
    if (base.length > 0 && !deBase) throw danado('estilos');
    if (deBase && deBase.formato !== estilo.formato && !estilo.aplicaFormato) {
      throw danado('estilos');
    }
  }
  return celdas.length;
}

/** Lleva la cuenta de dónde va cada elemento; lanza si uno no está en su lugar. */
function revisorDeUbicaciones(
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

function revisarUbicaciones(
  xml: string,
  ubicaciones: Ubicaciones,
  limites: LimitesXlsx,
  presupuesto: Presupuesto,
): void {
  const revisar = revisorDeUbicaciones(ubicaciones);
  const pila: string[] = [];
  recorrerEtiquetas(
    xml,
    (nombre, atributos) => {
      contarElemento(presupuesto, limites);
      revisar(nombre, pila.at(-1));
      ubicaciones.atributos?.(nombre, atributos);
      pila.push(nombre);
    },
    { alCerrar: () => pila.pop(), principal: true },
  );
}

/** Propiedades de un tramo con formato (ECMA-376 `CT_RPrElt`), en cualquier orden y sin hijos. */
const PROPIEDADES_TRAMO = new Set([
  'rFont',
  'charset',
  'family',
  'b',
  'i',
  'strike',
  'outline',
  'shadow',
  'condense',
  'extend',
  'color',
  'sz',
  'u',
  'vertAlign',
  'scheme',
]);

/**
 * Hijos de cada elemento de los datos de la hoja y de los textos (ECMA-376 `CT_SheetData`,
 * `CT_Row`, `CT_Cell`, `CT_Rst`, `CT_RElt`), con su rango: van en orden de rango, y con el
 * mismo rango solo se repite el mismo elemento si está en REPETIBLES (así `<t>` y `<r>` se
 * excluyen). Un elemento que no está aquí como padre (`t`, `v`, `f`...) no tiene hijos.
 *
 * exceljs no valida la estructura: junta textos de distintos elementos, se queda con el último
 * `<t>` de un texto y da por cerrada la celda ante cualquier cierre que no conoce (las filas que
 * siguen se pierden o se leen como otra cosa). Lo que se importa dejaría de ser lo que muestra
 * Excel. Por eso no se acepta nada más, ni siquiera `<extLst>` en filas o celdas.
 */
const HIJOS: Record<string, Record<string, number>> = {
  sst: { si: 0 },
  si: { t: 0, r: 0, rPh: 1, phoneticPr: 2 },
  sheetData: { row: 0 },
  row: { c: 0 },
  c: { f: 0, v: 1, is: 2 },
  is: { t: 0, r: 0 },
  r: { rPr: 0, t: 1 },
  rPh: { t: 0 },
};

const REPETIBLES = new Set(['si', 'r', 'rPh', 'row', 'c']);

/** Un elemento abierto de los datos o de los textos, con el último hijo que se le vio. */
interface Marco {
  nombre: string;
  rango: number;
  ultimo: string;
}

function marco(nombre: string): Marco {
  return { nombre, rango: -1, ultimo: '' };
}

/** `hijo` puede ir ahora dentro de `padre` (ver HIJOS); si puede, queda como su último hijo. */
function hijoValido(padre: Marco, hijo: string): boolean {
  if (padre.nombre === 'rPr') return PROPIEDADES_TRAMO.has(hijo);
  const rango = HIJOS[padre.nombre]?.[hijo];
  if (rango === undefined || rango < padre.rango) return false;
  if (rango === padre.rango && (hijo !== padre.ultimo || !REPETIBLES.has(hijo))) return false;
  padre.rango = rango;
  padre.ultimo = hijo;
  return true;
}

/**
 * Tramos con formato (`<r>`, `<rPh>`) de un texto. Excel usa pocos; leer un texto con formato
 * recorre cada tramo, y miles de tramos vacíos costaban sin sumar caracteres.
 */
const TRAMOS_MAXIMOS = 256;

/**
 * Costo de leer cada texto compartido (`<si>`), en orden: sus caracteres más sus tramos. Cada
 * texto tiene ≤ largoTextoMaximo caracteres y ≤ TRAMOS_MAXIMOS tramos, y la estructura de HIJOS,
 * con el texto solo dentro de `<t>`.
 */
function revisarTextosCompartidos(
  xml: string,
  limites: LimitesXlsx,
  presupuesto: Presupuesto,
): number[] {
  const costos: number[] = [];
  const pila: Marco[] = [];
  let caracteres = 0;
  let tramos = 0;
  recorrerEtiquetas(
    xml,
    (etiqueta) => {
      contarElemento(presupuesto, limites);
      const padre = pila.at(-1);
      if (padre === undefined ? etiqueta !== 'sst' : !hijoValido(padre, etiqueta)) {
        throw danado('textos compartidos');
      }
      pila.push(marco(etiqueta));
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
        if (pila.at(-1)?.nombre !== 't') {
          if (t.trim() !== '' && pila.length > 0) throw danado('textos compartidos');
          return;
        }
        // exceljs decodifica _xHHHH_ en los textos compartidos solo con mayúsculas; Excel también
        // con minúsculas: S_x002d_1 se veía S-1 y se importaba tal cual.
        for (const [, hex] of t.matchAll(new RegExp(ESCAPE_XSTRING, 'g'))) {
          if (hex !== hex!.toUpperCase()) throw danado('textos compartidos');
        }
        caracteres += t.length;
        if (caracteres > limites.largoTextoMaximo) throw textoLargo(limites);
        costos[costos.length - 1]! += t.length;
      },
      alCerrar: () => {
        pila.pop();
      },
      principal: true,
    },
  );
  return costos;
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
}

/** Carácter escrito como _xHHHH_ (ECMA-376 ST_Xstring). */
const ESCAPE_XSTRING = /_x([0-9A-Fa-f]{4})_/;

/** Tipos de celda (atributo `t`) que Excel escribe; exceljs lee cualquier otro como número. */
const TIPOS_CELDA = new Set(['n', 's', 'b', 'e', 'str', 'inlineStr']);

/** Un número como lo escribe Excel. exceljs usa parseFloat, que ignora lo que sobra ("2584-06-21"). */
const NUMERO_XML = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

/** Medidas por defecto de `<sheetFormatPr>`: con menos de 1, filas o columnas se ven ocultas. */
const MEDIDAS_POR_DEFECTO = ['defaultRowHeight', 'defaultColWidth', 'baseColWidth'];

function revisarHoja(
  xml: string,
  limites: LimitesXlsx,
  presupuesto: Presupuesto,
  /** Costo de cada texto compartido, y cuántos estilos de celda hay (null: sin styles.xml). */
  { costos, estilos }: { costos: readonly number[]; estilos: number | null },
  revision: RevisionXlsx,
): void {
  // Los atributos se leen con saxes, el mismo parser de exceljs. Con una regex, un atributo
  // escondido en el valor de otro (x=' ref="A1"' ref="A1:XFD1048576") engañaba la revisión.
  let filas = 0;
  let celda: CeldaAbierta | null = null;
  // Filas y celdas con su número, en orden y sin repetir: exceljs deja la última repetida (y una
  // fila sin número la pierde), mientras Excel muestra la primera o repara el archivo.
  let filaActual = 0;
  let columnaActual = 0;
  let ultimaColumnaDefinida = 0;
  const ubicacion = revisorDeUbicaciones(UBICACIONES_HOJA);
  /** Elementos abiertos de la hoja; desde <sheetData>, con la estructura de HIJOS. */
  const pila: Marco[] = [];
  let enDatos = false;
  recorrerEtiquetas(
    xml,
    (nombre, atributos) => {
      contarElemento(presupuesto, limites);
      const padre = pila.at(-1);
      if (enDatos) {
        if (!hijoValido(padre!, nombre)) throw danado('celda');
        // Con fórmula, exceljs lee como número lo que guarda <is>: "1 200 000" se importaba 1.
        if (nombre === 'is' && (celda?.tipo !== 'inlineStr' || celda.formula)) {
          throw danado('celda');
        }
        if (nombre === 'v' && celda?.tipo === 'inlineStr') throw danado('celda');
      } else {
        ubicacion(nombre, padre?.nombre);
      }
      pila.push(marco(nombre));
      switch (nombre) {
        case 'sheetData':
          enDatos = true;
          break;
        case 'sheetFormatPr':
          // Filas o columnas ocultas por defecto: Excel no muestra lo que se importaría.
          if (/^(1|true)$/.test(atributos['zeroHeight'] ?? '')) throw ocultasPorDefecto();
          for (const medida of MEDIDAS_POR_DEFECTO) {
            const valor = atributos[medida];
            if (valor !== undefined && !(Number(valor) >= 1)) throw ocultasPorDefecto();
          }
          break;
        case 'c': {
          if (++presupuesto.celdas > limites.celdasMaximas) throw demasiado('celdas');
          const tipo = atributos['t'];
          if (tipo !== undefined && !TIPOS_CELDA.has(tipo)) throw danado('tipo de celda');
          const referencia = /^([A-Z]{1,3})(\d{1,7})$/.exec(atributos['r'] ?? '');
          const columnaCelda = referencia ? columna(referencia[1]!) : 0;
          if (
            !referencia ||
            Number(referencia[2]) !== filaActual ||
            columnaCelda <= columnaActual ||
            columnaCelda > COLUMNA_MAXIMA
          ) {
            throw danado('celda');
          }
          columnaActual = columnaCelda;
          // Un estilo que no existe: exceljs no ve formato y Excel repara el archivo.
          const estilo = atributos['s'];
          if (
            estilo !== undefined &&
            (!ENTERO.test(estilo) || (estilos !== null && Number(estilo) >= estilos))
          ) {
            throw danado('estilo de celda');
          }
          celda = {
            tipo,
            referencia: atributos['r'],
            texto: '',
            tramos: 0,
            formula: false,
            valor: false,
          };
          break;
        }
        case 'v':
          if (celda) celda.valor = true;
          break;
        case 'r':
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
          const r = atributos['r'] ?? '';
          if (!/^[1-9]\d{0,6}$/.test(r) || Number(r) <= filaActual) throw danado('número de fila');
          if (Number(r) > limites.filasMaximas) throw demasiadasFilas(limites);
          if (atributos['ht'] !== undefined && !NUMERO_XML.test(atributos['ht'])) {
            throw danado('alto de fila');
          }
          filaActual = Number(r);
          columnaActual = 0;
          break;
        }
        case 'col': {
          // exceljs crea un objeto por cada número de columna hasta `max`, sin tope.
          const min = numeroColumna(atributos['min']);
          const max = numeroColumna(atributos['max']);
          // En orden y sin superponerse: exceljs ordena y se queda con la primera.
          if (min === null || max === null || min > max || min <= ultimaColumnaDefinida) {
            throw danado('ancho de columnas');
          }
          if (atributos['width'] !== undefined && !NUMERO_XML.test(atributos['width'])) {
            throw danado('ancho de columnas');
          }
          ultimaColumnaDefinida = max;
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
        const abierto = pila.at(-1)!.nombre;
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
        pila.pop();
        if (nombre === 'sheetData') enDatos = false;
        if (nombre !== 'c' || !celda) return;
        revisarValor(celda);
        sumarTexto(costoDeCelda(celda, costos), limites, presupuesto);
        celda = null;
      },
      principal: true,
    },
  );
}

/**
 * El valor de la celda es el que Excel muestra: un número limpio en las celdas numéricas, 0 o 1
 * en las lógicas, y texto de fórmula (`t="str"`) solo con su fórmula. Con fórmula, exceljs lee
 * como número un valor de tipo `s` (el número del texto, no el texto) y decodifica dos veces el
 * de tipo `str` (`&amp;amp;` se importaba `&`): se rechazan los dos casos.
 */
function revisarValor(celda: CeldaAbierta): void {
  // En la celda exceljs no decodifica _xHHHH_ y Excel sí: pag_x006F_s@... se veía pagos@...
  if (ESCAPE_XSTRING.test(celda.texto)) throw danado('celda');
  if (celda.tipo === 'str' && !celda.formula) throw danado('celda');
  if (celda.formula && (celda.tipo === 's' || celda.tipo === 'inlineStr')) throw danado('celda');
  if (celda.tipo === 'str' && /&(?:lt|gt|amp|apos|quot);/.test(celda.texto)) {
    throw danado('celda');
  }
  if (!celda.valor) return;
  const valido =
    celda.tipo === undefined || celda.tipo === 'n'
      ? NUMERO_XML.test(celda.texto)
      : celda.tipo === 'b'
        ? /^[01]$/.test(celda.texto)
        : true;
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

/** Espacio de nombres de SpreadsheetML (el de los elementos de exceljs). */
const ESPACIO_PRINCIPAL = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
/** Espacio de nombres de Markup Compatibility (`mc:AlternateContent`). */
const ESPACIO_MCE = 'http://schemas.openxmlformats.org/markup-compatibility/2006';

/** Atributos lógicos de las partes de SpreadsheetML que cambian lo que se ve o se lee. */
const BOOLEANOS = [
  'hidden',
  'zeroHeight',
  'customHeight',
  'customWidth',
  'collapsed',
  'applyNumberFormat',
];

interface EventosXml {
  alTexto?: (texto: string) => void;
  alCerrar?: (nombre: string) => void;
  /**
   * La parte es de SpreadsheetML y la lee exceljs (libro, hojas, textos, estilos). exceljs
   * compara los nombres tal cual, sin espacios de nombres, y Excel los resuelve: `<x:row>` con
   * x = SpreadsheetML es una fila para Excel y nada para exceljs, y `<row xmlns="otro">` al revés.
   * Por eso un elemento va sin prefijo si y solo si es de SpreadsheetML, y no hay elementos de
   * SpreadsheetML dentro de `mc:AlternateContent` (Excel elige una opción; exceljs las lee todas).
   */
  principal?: boolean;
}

/**
 * Recorre las etiquetas con saxes, el parser de exceljs, resolviendo los espacios de nombres. Los
 * elementos de SpreadsheetML llegan por su nombre local; los demás, con su prefijo (`x14:ext`).
 * Si el XML está mal formado, exceljs también fallaría: se rechaza. También se rechaza el CDATA:
 * exceljs lo descarta y Excel lo lee, así que `<v>25<![CDATA[0000]]></v>` se ve 250000 y se
 * importaba 25 (Excel nunca lo escribe).
 */
function recorrerEtiquetas(
  xml: string,
  alAbrir: (nombre: string, atributos: Record<string, string>) => void,
  { alTexto, alCerrar, principal = false }: EventosXml = {},
): void {
  const parser = new SaxesParser({ xmlns: true });
  const nombre = (nodo: { uri: string; local: string; name: string }) =>
    nodo.uri === ESPACIO_PRINCIPAL ? nodo.local : nodo.name;
  let alternativas = 0;
  parser.on('opentag', (nodo) => {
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
    for (const [clave, atributo] of Object.entries(nodo.attributes))
      atributos[clave] = atributo.value;
    if (principal) {
      // exceljs solo entiende "1" y "true"; Excel también " 1" (xsd:boolean admite espacios).
      for (const booleano of BOOLEANOS) {
        const valor = atributos[booleano];
        if (valor !== undefined && !/^(?:0|1|true|false)$/.test(valor)) throw danado('atributo');
      }
    }
    alAbrir(nombre(nodo), atributos);
  });
  // Excel no escribe CDATA ni DOCTYPE.
  for (const evento of ['cdata', 'doctype'] as const) {
    parser.on(evento, () => {
      throw danado('XML');
    });
  }
  if (alTexto) parser.on('text', alTexto);
  parser.on('closetag', (nodo) => {
    if (principal && nodo.uri === ESPACIO_MCE && nodo.local === 'AlternateContent') {
      alternativas--;
    }
    alCerrar?.(nombre(nodo));
  });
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

const decodificador = new TextDecoder('utf-8', { fatal: true });
/** El XML de una parte: UTF-8 válido, sin declarar otra codificación (Excel solo escribe UTF-8). */
function texto(datos: Uint8Array): string {
  let xml: string;
  try {
    xml = decodificador.decode(datos);
  } catch {
    throw danado('codificación');
  }
  if (/^<\?xml[^>]*\sencoding\s*=\s*["'](?!utf-8["'])/i.test(xml)) throw danado('codificación');
  return xml;
}

/** El nombre de una parte lo escribe quien arma el archivo: solo se repite si es corto y normal. */
const mostrarParte = (nombre: string) =>
  /^[\w./[\]-]{1,64}$/.test(nombre) ? nombre : 'con un nombre no válido';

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
