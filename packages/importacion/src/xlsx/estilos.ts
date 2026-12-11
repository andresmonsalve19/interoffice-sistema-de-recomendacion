/** Estilos del libro (`xl/styles.xml`): el formato de número que muestra Excel. */
import { ArchivoInvalidoError, danado } from './errores.js';
import type { LimitesXlsx } from './limites.js';
import { contarElemento, type Presupuesto } from './presupuesto.js';
import { recorrerEtiquetas, revisorDeUbicaciones, type Ubicaciones } from './xml.js';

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
export const ENTERO = /^(?:0|[1-9]\d{0,4})$/;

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
export function revisarEstilos(
  xml: string,
  limites: LimitesXlsx,
  presupuesto: Presupuesto,
): number {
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
