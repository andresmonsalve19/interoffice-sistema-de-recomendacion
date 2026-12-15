/**
 * Textos compartidos (`xl/sharedStrings.xml`) y la estructura de los textos y de los datos de la
 * hoja, que las dos partes comparten.
 */
import { danado } from './errores.js';
import type { LimitesXlsx } from './limites.js';
import { contarElemento, demasiado, textoLargo, type Presupuesto } from './presupuesto.js';
import { recorrerEtiquetas } from './xml.js';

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
export interface Marco {
  nombre: string;
  rango: number;
  ultimo: string;
}

export function marco(nombre: string): Marco {
  return { nombre, rango: -1, ultimo: '' };
}

/** `hijo` puede ir ahora dentro de `padre` (ver HIJOS); si puede, queda como su último hijo. */
export function hijoValido(padre: Marco, hijo: string): boolean {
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
export const TRAMOS_MAXIMOS = 256;

/** Carácter escrito como _xHHHH_ (ECMA-376 ST_Xstring). */
export const ESCAPE_XSTRING = /_x([0-9A-Fa-f]{4})_/;

/**
 * Costo de leer cada texto compartido (`<si>`), en orden: sus caracteres más sus tramos. Cada
 * texto tiene ≤ largoTextoMaximo caracteres y ≤ TRAMOS_MAXIMOS tramos, y la estructura de HIJOS,
 * con el texto solo dentro de `<t>`.
 */
export function revisarTextosCompartidos(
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
