/** Una hoja (`xl/worksheets/sheetN.xml`): filas, celdas, rangos y lo que se vería en Excel. */
import { COLUMNA_MAXIMA, numeroDeColumna } from './columnas.js';
import { ArchivoInvalidoError, danado } from './errores.js';
import { ENTERO } from './estilos.js';
import type { LimitesXlsx, RevisionXlsx } from './limites.js';
import {
  contarElemento,
  demasiado,
  sumarTexto,
  textoLargo,
  type Presupuesto,
} from './presupuesto.js';
import { ESCAPE_XSTRING, hijoValido, marco, TRAMOS_MAXIMOS, type Marco } from './textos.js';
import { recorrerEtiquetas, revisorDeUbicaciones, type Ubicaciones } from './xml.js';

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

/** Tipos de celda (atributo `t`) que Excel escribe; exceljs lee cualquier otro como número. */
const TIPOS_CELDA = new Set(['n', 's', 'b', 'e', 'str', 'inlineStr']);

/** Un número como lo escribe Excel. exceljs usa parseFloat, que ignora lo que sobra ("2584-06-21"). */
const NUMERO_XML = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

/** Medidas por defecto de `<sheetFormatPr>`: con menos de 1, filas o columnas se ven ocultas. */
const MEDIDAS_POR_DEFECTO = ['defaultRowHeight', 'defaultColWidth', 'baseColWidth'];

export function revisarHoja(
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
      // Con "Mostrar un cero en las celdas que tienen un valor cero" apagado, un stock 0 se ve
      // vacío y se importa 0. Se mira en cualquier elemento: Excel lo lee de <sheetView>.
      if (/^(0|false)$/.test(atributos['showZeros'] ?? '')) throw ocultaCeros();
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
          const columnaCelda = referencia ? numeroDeColumna(referencia[1]!) : 0;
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

/** "B3:D5" → área 9; "E7" → área 1; null si no es un rango de celdas (p. ej. "A:A"). */
function areaDeRango(rango: string): { area: number; filaHasta: number } | null {
  const m = /^\$?([A-Z]{1,3})\$?(\d{1,7})(?::\$?([A-Z]{1,3})\$?(\d{1,7}))?$/i.exec(rango);
  if (!m) return null;
  const c1 = numeroDeColumna(m[1]!);
  const f1 = Number(m[2]);
  const c2 = m[3] ? numeroDeColumna(m[3]) : c1;
  const f2 = m[4] ? Number(m[4]) : f1;
  if (f1 < 1 || f2 < 1) return null;
  return {
    area: (Math.abs(f2 - f1) + 1) * (Math.abs(c2 - c1) + 1),
    filaHasta: Math.max(f1, f2),
  };
}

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

const ocultaCeros = () =>
  new ArchivoInvalidoError(
    'Una hoja oculta los ceros: en Opciones de Excel, Avanzadas, active "Mostrar un cero en las ' +
      'celdas que tienen un valor cero" para esa hoja y guarde el archivo.',
  );

const demasiadasFilas = (limites: LimitesXlsx) =>
  new ArchivoInvalidoError(`La hoja tiene más de ${limites.filasMaximas} filas.`);
