/**
 * Lector del Excel de listas de precios en el formato actual de Interoffice (context/07):
 *
 * - Una hoja con la lista por libro (p. ej. "CLIENTE FINAL" = lista 1, "CLIENTE FINAL REPETITIVO" =
 *   lista 2). Las hojas sin el encabezado (p. ej. INSTRUCCIONES de la plantilla) se ignoran.
 * - Encabezado `GRUPO | CODIGO | RFERENCIA [sic] | DESCRIPCION | VALOR UNITARIO` (también se acepta
 *   "REFERENCIA"). Las columnas se ubican por su encabezado, no por su posición.
 * - Fila de sección: una fila combinada que cubre las 5 columnas, o una fila con solo GRUPO
 *   (p. ej. "KIT SILLAS EJECUTIVAS", que no está combinada).
 * - Celda de precio combinada en varias filas = paquete: los ítems se venden juntos con un solo
 *   precio, que va en la primera fila. Se etiqueta con el rango (p. ej. "PAQ-E110-112").
 * - GRUPO vacío → se usa la sección (PRANNA, MURANO y SILVERTEX no lo traen).
 * - Precio: número entero > 0 o el resultado guardado de una fórmula (nunca se evalúa).
 *
 * No escribe en la BD: devuelve las filas tal como están (sin espacios al borde), con errores por
 * fila (impiden importar) y avisos (no lo impiden; tarea 2.5). Los duplicados se detectan con la
 * misma clave natural que usa la BD (`@interoffice/db/normalizacion`).
 */
import { claveProducto, normalizarCodigo, normalizarEspacios } from '@interoffice/db/normalizacion';
import { PRECIO_MAXIMO, tieneInvisibles as invisibles } from '@interoffice/shared';
import type { Cell, CellValue, Worksheet } from 'exceljs';
import {
  formatoDePrecioValido,
  numeroCelda,
  problemaDeClave,
  rangoDeCelda,
  rangosCombinados,
  textoCelda,
} from '../xlsx/celdas.js';
import {
  abrirLibro,
  columnaMuyLarga,
  comparable,
  FormatoExcelError,
  filaOculta,
  hojaConEncabezado,
  type OpcionesLectura,
  type Problema,
} from '../xlsx/libro.js';

export type { OpcionesLectura, Problema };

export interface FilaLista {
  /** Número de fila en el Excel (para los mensajes y la trazabilidad). */
  fila: number;
  seccion: string;
  grupo: string;
  /** null si la celda está vacía (context/12 A3). */
  codigo: string | null;
  /**
   * Cruda (solo sin espacios al borde), para que el CSV de context/data salga igual: antes de la
   * BD se normaliza con `normalizarEspacios`, o se busca por `claveProducto`.
   */
  referencia: string;
  descripcion: string;
  /** Precio en COP sin IVA. null en las filas de un paquete que no son la primera. */
  precio: number | null;
  /** Etiqueta del paquete (celdas de precio combinadas), o null. */
  paquete: string | null;
}

export interface ListaLeida {
  hoja: string;
  titulo: string;
  filas: FilaLista[];
  /** Impiden importar. */
  errores: Problema[];
  /** Se muestran en la vista previa pero no impiden importar. */
  avisos: Problema[];
}

/** El archivo no tiene el formato de lista de Interoffice. */
export class FormatoListaError extends FormatoExcelError {
  override readonly name: string = 'FormatoListaError';
}

/** El mismo tope del CRUD del admin (`@interoffice/shared`). */
export { PRECIO_MAXIMO };
/** Columnas que identifican el producto de cada precio. */
const CLAVES = ['codigo', 'referencia'] as const;

/** Topes técnicos de texto (los datos actuales llegan a 35 y 156 caracteres). */
const LARGO_MAXIMO = { referencia: 200, descripcion: 1_000 } as const;
/**
 * Tope de caracteres de cada celda, medido antes de leerla (`columnaMuyLarga`): las celdas
 * combinadas devuelven el texto de la principal, así que un texto enorme se leería en cada celda.
 */
const TOPES_CELDA = {
  grupo: 1_000,
  codigo: 200,
  referencia: 1_000,
  descripcion: 2_000,
  precio: 64,
} as const;

export const COLUMNAS_LISTA = {
  grupo: ['GRUPO'],
  codigo: ['CODIGO'],
  referencia: ['REFERENCIA', 'RFERENCIA'],
  descripcion: ['DESCRIPCION'],
  precio: ['VALOR UNITARIO'],
} as const;
type Columna = keyof typeof COLUMNAS_LISTA;
/** Como se escriben en la plantilla y en los Excel actuales. */
const NOMBRES: Record<Columna, string> = {
  grupo: COLUMNAS_LISTA.grupo[0],
  codigo: COLUMNAS_LISTA.codigo[0],
  referencia: COLUMNAS_LISTA.referencia[0],
  descripcion: COLUMNAS_LISTA.descripcion[0],
  precio: COLUMNAS_LISTA.precio[0],
};

export async function leerListaPrecios(
  archivo: Uint8Array,
  opciones: OpcionesLectura = {},
): Promise<ListaLeida> {
  const crearError = (mensaje: string, opcionesError?: ErrorOptions) =>
    new FormatoListaError(mensaje, opcionesError);
  const { libro, limites } = await abrirLibro(archivo, opciones, { crearError });
  const { hoja, filaEncabezado, columnas, avisos } = hojaConEncabezado(
    libro,
    limites,
    {
      titulos: COLUMNAS_LISTA,
      nombres: NOMBRES,
      descripcion: Object.values(NOMBRES).join(' | '),
    },
    crearError,
  );
  const lista = leerHoja(hoja, filaEncabezado, columnas);
  return { ...lista, avisos: [...avisos, ...lista.avisos] };
}

function leerHoja(
  hoja: Worksheet,
  filaEncabezado: number,
  columnas: Record<Columna, number>,
): ListaLeida {
  const indices = Object.values(columnas);
  const primeraColumna = Math.min(...indices);
  const ultimaColumna = Math.max(...indices);
  const rangos = rangosCombinados(hoja);
  const filas: FilaLista[] = [];
  const errores: Problema[] = [];
  const avisos: Problema[] = [];
  let seccion = '';

  const titulo = Array.from({ length: filaEncabezado - 1 }, (_, i) =>
    textoCelda(hoja.getRow(i + 1).getCell(columnas.grupo).value),
  )
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ');

  // Paquetes por etiqueta: sus filas y el precio de la primera.
  const paquetes = new Map<
    string,
    { filas: FilaLista[]; filaPrincipal: number; precio: number | null; precioConError: boolean }
  >();

  for (let n = filaEncabezado + 1; n <= hoja.rowCount; n++) {
    const fila = hoja.getRow(n);
    const muyLarga = columnaMuyLarga(fila, columnas, TOPES_CELDA);
    if (muyLarga) {
      errores.push({
        fila: n,
        mensaje: `El texto de ${NOMBRES[muyLarga]} es demasiado largo (máximo ${TOPES_CELDA[muyLarga]} caracteres).`,
      });
      continue;
    }
    const celda = (c: Columna) => fila.getCell(columnas[c]);
    const texto = (c: Columna) => textoCelda(celda(c).value);
    const valores = (Object.keys(COLUMNAS_LISTA) as Columna[]).map(texto);
    if (valores.every((v) => v === '')) continue;

    // ── Fila de sección ──
    const rangoGrupo = rangoDeCelda(rangos, celda('grupo'));
    const seccionCombinada =
      rangoGrupo !== null &&
      rangoGrupo.filaDesde === rangoGrupo.filaHasta &&
      rangoGrupo.columnaDesde <= primeraColumna &&
      rangoGrupo.columnaHasta >= ultimaColumna;
    const soloGrupo = valores.slice(1).every((v) => v === '');
    if (seccionCombinada || soloGrupo) {
      seccion = textoCelda(celda('grupo').master.value);
      if (tieneInvisibles(seccion)) {
        errores.push({
          fila: n,
          mensaje:
            'La sección tiene caracteres invisibles (de control o de formato); escríbala de nuevo.',
        });
      }
      continue;
    }
    if (filaOculta(fila)) {
      avisos.push({ fila: n, mensaje: 'La fila está oculta en Excel y se importa igual.' });
    }
    // El código y la referencia atan el precio al producto (`problemaDeClave`).
    const conFormato = CLAVES.filter((c) => problemaDeClave(celda(c)) === 'formato');
    if (conFormato.length > 0) {
      errores.push({
        fila: n,
        mensaje: `El formato de ${conFormato.map((c) => NOMBRES[c]).join(' y ')} puede mostrar en Excel otro valor: use el formato General o Texto.`,
      });
      continue;
    }
    const conDecimales = CLAVES.filter((c) => problemaDeClave(celda(c)) === 'numero');
    if (conDecimales.length > 0) {
      errores.push({
        fila: n,
        mensaje: `${conDecimales.map((c) => NOMBRES[c]).join(' y ')} ${conDecimales.length > 1 ? 'deben' : 'debe'} ser un número entero de hasta 11 cifras o un texto.`,
      });
      continue;
    }

    const referencia = texto('referencia');
    const descripcion = texto('descripcion');
    const codigo = texto('codigo') || null;
    // Llegan a la BD, a la vista previa y al cliente: un U+202E invertiría lo que se ve y un ESC
    // falsearía la terminal del CLI (auditoría de la 2.5). Como en el stock, los saltos de línea y
    // tabuladores cuentan como espacios (la clave de la BD los normaliza).
    if (tieneInvisibles(`${codigo ?? ''} ${referencia}`)) {
      errores.push({
        fila: n,
        mensaje:
          'El código o la referencia tiene caracteres invisibles (de control o de formato); ' +
          'escríbalo de nuevo.',
      });
      continue;
    }
    // El grupo y la descripción llegan al catálogo que lee la IA: los caracteres de etiqueta
    // (U+E0000–E007F) serían instrucciones invisibles (inyección de prompt).
    if (tieneInvisibles(`${texto('grupo')} ${descripcion}`)) {
      errores.push({
        fila: n,
        mensaje:
          'El grupo o la descripción tiene caracteres invisibles (de control o de formato); ' +
          'escríbalo de nuevo.',
      });
    }
    if (!referencia) errores.push({ fila: n, mensaje: 'Falta la referencia.' });
    if (!seccion) errores.push({ fila: n, mensaje: 'La fila no está bajo ninguna sección.' });
    if (referencia.length > LARGO_MAXIMO.referencia) {
      errores.push({
        fila: n,
        mensaje: `La referencia es muy larga (máximo ${LARGO_MAXIMO.referencia} caracteres).`,
      });
    }
    if (descripcion.length > LARGO_MAXIMO.descripcion) {
      errores.push({
        fila: n,
        mensaje: `La descripción es muy larga (máximo ${LARGO_MAXIMO.descripcion} caracteres).`,
      });
    }

    // ── Precio: propio o de un paquete (celda combinada en varias filas) ──
    const celdaPrecio = celda('precio');
    const rangoPrecio = rangoDeCelda(rangos, celdaPrecio);
    const item: FilaLista = {
      fila: n,
      seccion,
      grupo: texto('grupo') || seccion,
      codigo,
      referencia,
      descripcion,
      precio: null,
      paquete: null,
    };
    if (rangoPrecio && rangoPrecio.filaHasta > rangoPrecio.filaDesde) {
      item.paquete = `PAQ-${celdaPrecio.master.address}-${rangoPrecio.filaHasta}`;
      const abierto = paquetes.get(item.paquete) ?? {
        filas: [],
        filaPrincipal: rangoPrecio.filaDesde,
        precio: null,
        precioConError: false,
      };
      abierto.filas.push(item);
      if (celdaPrecio.address === celdaPrecio.master.address) {
        const antes = errores.length;
        item.precio = leerPrecio(celdaPrecio, n, errores);
        abierto.precio = item.precio;
        abierto.precioConError = errores.length > antes;
      }
      paquetes.set(item.paquete, abierto);
    } else {
      const antes = errores.length;
      item.precio = leerPrecio(celdaPrecio, n, errores);
      if (item.precio === null && errores.length === antes) {
        errores.push({ fila: n, mensaje: 'Falta el precio.' });
      }
    }
    filas.push(item);
  }

  const filasConError = new Set(errores.map((e) => e.fila));
  for (const [etiqueta, p] of paquetes) {
    const primera = p.filas[0]!.fila;
    // Si la fila principal se descartó por otro error (p. ej. el formato del código), su precio no
    // se leyó: decir además "no tiene precio" confundiría. (Una principal vacía se descarta sin
    // error: ahí sí falta el precio.)
    const principalDescartada = primera !== p.filaPrincipal && filasConError.has(p.filaPrincipal);
    if (p.precio === null && !p.precioConError && !principalDescartada) {
      errores.push({ fila: primera, mensaje: `El paquete ${etiqueta} no tiene precio.` });
    }
    // La clave del paquete son los códigos de sus ítems (ADR-003).
    for (const f of p.filas.filter((f) => f.codigo === null)) {
      errores.push({
        fila: f.fila,
        mensaje: `El ítem no tiene código y es parte del paquete ${etiqueta}.`,
      });
    }
  }

  revisarDuplicados(filas, errores, avisos);
  return { hoja: hoja.name, titulo, filas, errores, avisos };
}

/**
 * Caracteres invisibles (`tieneInvisibles` de shared: U+202E, ancho cero, etiquetas, selectores
 * de variación…). Los saltos de línea y tabuladores cuentan como espacios, como en la clave de
 * la BD.
 */
const tieneInvisibles = (texto: string) => invisibles(normalizarEspacios(texto));

function leerPrecio(celda: Cell, fila: number, errores: Problema[]): number | null {
  const error = (mensaje: string) => {
    errores.push({ fila, mensaje });
    return null;
  };
  const valor = celda.value;
  // Un formato como "250.000" o #,##0, hace que Excel muestre otro precio del que se importa.
  if (!formatoDePrecioValido(celda.numFmt)) {
    return error(
      'El formato del precio puede mostrar en Excel otro valor: use un formato de número o de ' +
        'moneda ($) sin textos, escala, fracciones, porcentaje ni colores.',
    );
  }
  if (valor !== null && typeof valor === 'object' && !(valor instanceof Date)) {
    if ('error' in valor) return error(`El precio tiene un error de Excel (${valor.error}).`);
    if ('formula' in valor || 'sharedFormula' in valor) {
      const resultado = (valor as { result?: CellValue }).result;
      if (resultado === undefined || resultado === null) {
        return error(
          'El precio es una fórmula sin resultado guardado: abra el archivo en Excel, ' +
            'guárdelo y vuelva a subirlo.',
        );
      }
      if (typeof resultado === 'object' && 'error' in resultado) {
        return error(`La fórmula del precio da error (${resultado.error}).`);
      }
    }
  }
  const texto = textoCelda(valor);
  if (texto === '') return null;
  const numero = numeroCelda(valor);
  if (numero === null) return error(`El precio no es un número: "${texto.slice(0, 40)}".`);
  if (!Number.isInteger(numero)) {
    return error(`El precio tiene decimales (${numero}); se esperan pesos enteros.`);
  }
  if (numero <= 0) return error(`El precio debe ser mayor que cero (${numero}).`);
  if (numero > PRECIO_MAXIMO) return error(`El precio es demasiado alto (${numero}).`);
  return numero;
}

/**
 * - (código, referencia) repetido, con la clave natural de la BD (ADR-003) = error.
 * - Misma clave salvo tildes, mayúsculas o espacios = aviso (probable error de digitación).
 * - Código repetido con otra referencia = aviso: pasa en la lista actual (context/12 A1–A2).
 * - Sin código = aviso (context/12 A3).
 */
function revisarDuplicados(filas: FilaLista[], errores: Problema[], avisos: Problema[]): void {
  const porClave = new Map<string, number>();
  const parecidas = new Map<string, number>();
  const porCodigo = new Map<string, FilaLista>();
  for (const f of filas) {
    const codigo = normalizarCodigo(f.codigo);
    const clave = claveProducto(codigo, f.referencia);
    const previa = porClave.get(clave);
    if (previa !== undefined) {
      errores.push({
        fila: f.fila,
        mensaje: `Código y referencia repetidos (también en la fila ${previa}).`,
      });
      continue;
    }
    porClave.set(clave, f.fila);

    const parecida = claveProducto(codigo, comparable(f.referencia));
    const otraParecida = parecidas.get(parecida);
    if (otraParecida !== undefined) {
      avisos.push({
        fila: f.fila,
        mensaje: `La referencia "${f.referencia}" se parece a la de la fila ${otraParecida}.`,
      });
    } else {
      parecidas.set(parecida, f.fila);
    }

    if (codigo === null) {
      avisos.push({ fila: f.fila, mensaje: `"${f.referencia}" no tiene código.` });
      continue;
    }
    const otra = porCodigo.get(codigo);
    if (otra) {
      avisos.push({
        fila: f.fila,
        mensaje: `El código ${codigo} también está en la fila ${otra.fila} ("${otra.referencia}").`,
      });
    } else {
      porCodigo.set(codigo, f);
    }
  }
}
