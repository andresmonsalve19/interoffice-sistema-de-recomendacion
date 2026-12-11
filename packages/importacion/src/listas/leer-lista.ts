/**
 * Lector del Excel de listas de precios en el formato actual de Interoffice (context/07):
 *
 * - Una hoja por libro (p. ej. "CLIENTE FINAL" = lista 1, "CLIENTE FINAL REPETITIVO" = lista 2).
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
import { claveProducto, normalizarCodigo } from '@interoffice/db/normalizacion';
import ExcelJS, { type CellValue, type Row, type Worksheet } from 'exceljs';
import { LIMITES_XLSX, prepararXlsx, type LimitesXlsx } from '../xlsx/archivo.js';
import { numeroCelda, rangoDeCelda, rangosCombinados, textoCelda } from '../xlsx/celdas.js';

export interface FilaLista {
  /** Número de fila en el Excel (para los mensajes y la trazabilidad). */
  fila: number;
  seccion: string;
  grupo: string;
  /** null si la celda está vacía (context/12 A3). */
  codigo: string | null;
  referencia: string;
  descripcion: string;
  /** Precio en COP sin IVA. null en las filas de un paquete que no son la primera. */
  precio: number | null;
  /** Etiqueta del paquete (celdas de precio combinadas), o null. */
  paquete: string | null;
}

export interface Problema {
  fila: number | null;
  mensaje: string;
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

export interface OpcionesLectura {
  /** Cambia algunos límites técnicos del archivo (p. ej. en pruebas). */
  limites?: Partial<LimitesXlsx>;
}

export class FormatoListaError extends Error {
  override readonly name = 'FormatoListaError';
}

/** La columna `precio` es INTEGER de 32 bits (ADR-003). */
export const PRECIO_MAXIMO = 2_147_483_647;
/** Topes técnicos de texto (los datos actuales llegan a 35 y 156 caracteres). */
const LARGO_MAXIMO = { referencia: 200, descripcion: 1_000 } as const;

const COLUMNAS = {
  grupo: ['GRUPO'],
  codigo: ['CODIGO'],
  referencia: ['REFERENCIA', 'RFERENCIA'],
  descripcion: ['DESCRIPCION'],
  precio: ['VALOR UNITARIO'],
} as const;
type Columna = keyof typeof COLUMNAS;

/** Para comparar encabezados y posibles duplicados: sin tildes, mayúsculas y espacios simples. */
const comparable = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

export async function leerListaPrecios(
  archivo: Uint8Array,
  opciones: OpcionesLectura = {},
): Promise<ListaLeida> {
  const limites = { ...LIMITES_XLSX, ...opciones.limites };
  // Valida, descomprime con topes y rearma el ZIP: exceljs solo ve las partes revisadas.
  const zip = prepararXlsx(archivo, limites);

  const libro = new ExcelJS.Workbook();
  try {
    await libro.xlsx.load(zip);
  } catch (error) {
    throw new FormatoListaError('No se pudo leer el archivo de Excel (¿está dañado?).', {
      cause: error,
    });
  }
  const hojas = libro.worksheets.filter((h) => h.state === 'visible' || h.state === undefined);
  if (hojas.length !== 1) {
    throw new FormatoListaError(
      `El archivo debe tener una sola hoja con la lista; tiene ${hojas.length}.`,
    );
  }
  const hoja = hojas[0]!;
  if (hoja.rowCount > limites.filasMaximas) {
    throw new FormatoListaError(
      `La hoja tiene ${hoja.rowCount} filas; el máximo es ${limites.filasMaximas}.`,
    );
  }
  return leerHoja(hoja);
}

function leerHoja(hoja: Worksheet): ListaLeida {
  const { filaEncabezado, columnas } = buscarEncabezado(hoja);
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
    { filas: FilaLista[]; precio: number | null; precioConError: boolean }
  >();

  for (let n = filaEncabezado + 1; n <= hoja.rowCount; n++) {
    const fila = hoja.getRow(n);
    const celda = (c: Columna) => fila.getCell(columnas[c]);
    const texto = (c: Columna) => textoCelda(celda(c).value);
    const valores = (Object.keys(COLUMNAS) as Columna[]).map(texto);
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
      continue;
    }
    if (fila.hidden) {
      avisos.push({ fila: n, mensaje: 'La fila está oculta en Excel y se importa igual.' });
    }

    const referencia = texto('referencia');
    const descripcion = texto('descripcion');
    const codigo = texto('codigo') || null;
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
        precio: null,
        precioConError: false,
      };
      abierto.filas.push(item);
      if (celdaPrecio.address === celdaPrecio.master.address) {
        const antes = errores.length;
        item.precio = leerPrecio(celdaPrecio.value, n, errores);
        abierto.precio = item.precio;
        abierto.precioConError = errores.length > antes;
      }
      paquetes.set(item.paquete, abierto);
    } else {
      const antes = errores.length;
      item.precio = leerPrecio(celdaPrecio.value, n, errores);
      if (item.precio === null && errores.length === antes) {
        errores.push({ fila: n, mensaje: 'Falta el precio.' });
      }
    }
    filas.push(item);
  }

  for (const [etiqueta, p] of paquetes) {
    const primera = p.filas[0]!.fila;
    if (p.precio === null && !p.precioConError) {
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

function buscarEncabezado(hoja: Worksheet): {
  filaEncabezado: number;
  columnas: Record<Columna, number>;
} {
  for (let n = 1; n <= Math.min(10, hoja.rowCount); n++) {
    const fila: Row = hoja.getRow(n);
    const columnas: Partial<Record<Columna, number>> = {};
    fila.eachCell((celda, c) => {
      const nombre = comparable(textoCelda(celda.value));
      for (const [clave, nombres] of Object.entries(COLUMNAS) as [Columna, readonly string[]][]) {
        if (nombres.includes(nombre) && columnas[clave] === undefined) columnas[clave] = c;
      }
    });
    const faltan = (Object.keys(COLUMNAS) as Columna[]).filter((k) => columnas[k] === undefined);
    if (faltan.length === 0)
      return { filaEncabezado: n, columnas: columnas as Record<Columna, number> };
  }
  throw new FormatoListaError(
    'No se encontró el encabezado GRUPO | CODIGO | REFERENCIA | DESCRIPCION | VALOR UNITARIO ' +
      'en las primeras 10 filas.',
  );
}

function leerPrecio(valor: CellValue, fila: number, errores: Problema[]): number | null {
  const error = (mensaje: string) => {
    errores.push({ fila, mensaje });
    return null;
  };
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

    const parecida = `${codigo ?? ''}|${comparable(f.referencia)}`;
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
