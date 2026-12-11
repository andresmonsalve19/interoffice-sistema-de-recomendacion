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
 *
 * Dónde está cada paso: zip.ts (1, 2, 3 y 6), este archivo (el libro), hoja.ts, textos.ts,
 * estilos.ts, paquete.ts (relaciones y tipos de contenido), xml.ts (el parser y la codificación),
 * presupuesto.ts (lo que se cuenta), limites.ts (los topes) y columnas.ts (letras ↔ número).
 */
import { ArchivoInvalidoError, danado } from './errores.js';
import { revisarEstilos } from './estilos.js';
import { revisarHoja } from './hoja.js';
import { LIMITES_XLSX, type LimitesXlsx, type RevisionXlsx } from './limites.js';
import { revisarPaquete } from './paquete.js';
import { contarElemento, nuevoPresupuesto, type Presupuesto } from './presupuesto.js';
import { revisarTextosCompartidos } from './textos.js';
import { recorrerEtiquetas, revisorDeUbicaciones, texto, type Ubicaciones } from './xml.js';
import { armarZip, extraerPartes } from './zip.js';

export { ArchivoInvalidoError } from './errores.js';
export { LIMITES_XLSX, type LimitesXlsx, type RevisionXlsx } from './limites.js';
export { armarZip, extraerPartes } from './zip.js';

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

  const presupuesto = nuevoPresupuesto();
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

/**
 * Quita los nombres definidos (incluidas las áreas de impresión) de xl/workbook.xml: el parser no
 * los usa y exceljs crea un objeto por cada celda de su rango, así que uno de toda la hoja agota la
 * memoria. Se quitan con una regex, y luego se comprueba con el parser de exceljs que el libro
 * limpio es el original sin esos elementos, nada más: si no, la regex se equivocó (p. ej. con un
 * `>` dentro de un atributo) y el archivo se rechaza.
 */
function quitarNombresDefinidos(partes: Map<string, Uint8Array>): void {
  const original = texto(partes.get('xl/workbook.xml')!);
  const limpio = original.replace(
    /<((?:[\w.-]+:)?)definedNames\b[^>]*?(?:\/>|>[\s\S]*?<\/\1definedNames\s*>)/g,
    '',
  );
  const obtenido = contenidoSinNombres(limpio);
  if (obtenido.some((evento) => /^<definedNames? /.test(evento))) throw danado('nombres definidos');
  if (limpio === original) return;
  const esperado = contenidoSinNombres(original);
  if (obtenido.length !== esperado.length || obtenido.some((evento, i) => evento !== esperado[i])) {
    throw danado('nombres definidos');
  }
  partes.set('xl/workbook.xml', new TextEncoder().encode(limpio));
}

/**
 * Lo que lee exceljs del libro (elementos con sus atributos, cierres y texto), sin lo que hay
 * dentro de `<definedNames>`. El texto seguido se junta: al quitar un elemento, el texto de antes
 * y el de después quedan juntos.
 */
function contenidoSinNombres(xml: string): string[] {
  const eventos: string[] = [];
  let dentro = 0;
  const agregarTexto = (t: string) => {
    const ultimo = eventos.length - 1;
    if (eventos[ultimo]?.startsWith('#')) eventos[ultimo] += t;
    else eventos.push(`#${t}`);
  };
  recorrerEtiquetas(
    xml,
    (nombre, atributos) => {
      if (nombre === 'definedNames') dentro++;
      // Un <definedName> suelto, fuera de <definedNames>, queda en la lista y se rechaza.
      if (dentro === 0) eventos.push(`<${nombre} ${JSON.stringify(atributos)}`);
    },
    {
      alTexto: (t) => {
        if (dentro === 0) agregarTexto(t);
      },
      alCerrar: (nombre) => {
        if (dentro === 0) eventos.push(`</${nombre}`);
        if (nombre === 'definedNames') dentro--;
      },
      principal: true,
    },
  );
  return eventos;
}
