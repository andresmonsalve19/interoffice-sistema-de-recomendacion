/**
 * Lector del Excel de listas de precios en el formato actual de Interoffice (context/07):
 *
 * - Una hoja por libro (p. ej. "CLIENTE FINAL" = lista 1, "CLIENTE FINAL REPETITIVO" = lista 2).
 * - Encabezado `GRUPO | CODIGO | RFERENCIA [sic] | DESCRIPCION | VALOR UNITARIO` (también se acepta
 *   "REFERENCIA"). Las columnas se ubican por su encabezado, no por su posición.
 * - Fila de sección: una fila combinada de GRUPO a VALOR UNITARIO, o una fila con solo GRUPO
 *   (p. ej. "KIT SILLAS EJECUTIVAS", que no está combinada).
 * - Celda de precio combinada en varias filas = paquete: los ítems se venden juntos con un solo
 *   precio, que va en la primera fila. Se etiqueta con el rango (p. ej. "PAQ-E110-112").
 * - GRUPO vacío → se usa la sección (PRANNA, MURANO y SILVERTEX no lo traen).
 * - Precio: número entero > 0 o el resultado guardado de una fórmula (nunca se evalúa).
 *
 * No escribe en la BD ni normaliza claves: devuelve las filas tal como están (sin espacios al
 * borde), con errores por fila (que impiden importar) y avisos (que no; tarea 2.5).
 */
import ExcelJS, { type Row, type Worksheet } from 'exceljs';
import { validarArchivoXlsx, type LimitesXlsx, LIMITES_XLSX } from '../xlsx/archivo.js';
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
  limites?: LimitesXlsx;
  /** Máximo de filas de la hoja (docs/03: Excel con límite de filas). */
  filasMaximas?: number;
}

export class FormatoListaError extends Error {
  override readonly name = 'FormatoListaError';
}

const FILAS_MAXIMAS = 5_000;
const COLUMNAS = {
  grupo: ['GRUPO'],
  codigo: ['CODIGO'],
  referencia: ['REFERENCIA', 'RFERENCIA'],
  descripcion: ['DESCRIPCION'],
  precio: ['VALOR UNITARIO'],
} as const;
type Columna = keyof typeof COLUMNAS;

const sinTildes = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();

export async function leerListaPrecios(
  archivo: Uint8Array,
  opciones: OpcionesLectura = {},
): Promise<ListaLeida> {
  validarArchivoXlsx(archivo, opciones.limites ?? LIMITES_XLSX);

  const libro = new ExcelJS.Workbook();
  try {
    // exceljs tipa la entrada como ArrayBuffer (su propio "Buffer"); JSZip lo acepta tal cual.
    const copia = archivo.buffer.slice(archivo.byteOffset, archivo.byteOffset + archivo.byteLength);
    await libro.xlsx.load(copia as ArrayBuffer);
  } catch {
    throw new FormatoListaError('No se pudo leer el archivo de Excel (¿está dañado?).');
  }
  const hojas = libro.worksheets.filter((h) => h.state === 'visible' || h.state === undefined);
  if (hojas.length !== 1) {
    throw new FormatoListaError(
      `El archivo debe tener una sola hoja con la lista; tiene ${hojas.length}.`,
    );
  }
  const hoja = hojas[0]!;
  const filasMaximas = opciones.filasMaximas ?? FILAS_MAXIMAS;
  if (hoja.rowCount > filasMaximas) {
    throw new FormatoListaError(
      `La hoja tiene ${hoja.rowCount} filas; el máximo es ${filasMaximas}.`,
    );
  }
  return leerHoja(hoja);
}

function leerHoja(hoja: Worksheet): ListaLeida {
  const { filaEncabezado, columnas } = buscarEncabezado(hoja);
  const rangos = rangosCombinados(hoja);
  const filas: FilaLista[] = [];
  const errores: Problema[] = [];
  const avisos: Problema[] = [];
  let seccion = '';

  const titulo = Array.from({ length: filaEncabezado - 1 }, (_, i) =>
    textoCelda(hoja.getRow(i + 1).getCell(columnas.grupo).value),
  )
    .filter(Boolean)
    .join(' ');

  // Paquetes por etiqueta: sus filas y el precio de la primera.
  const paquetes = new Map<string, { filas: number[]; precio: number | null }>();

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
      rangoGrupo.columnaDesde <= columnas.grupo &&
      rangoGrupo.columnaHasta >= columnas.precio;
    const soloGrupo = valores.slice(1).every((v) => v === '');
    if (seccionCombinada || soloGrupo) {
      seccion = textoCelda(celda('grupo').master.value);
      continue;
    }

    const referencia = texto('referencia');
    const codigo = texto('codigo') || null;
    if (!referencia) errores.push({ fila: n, mensaje: 'Falta la referencia.' });
    if (!seccion) errores.push({ fila: n, mensaje: 'La fila no está bajo ninguna sección.' });

    // ── Precio: propio o de un paquete (celda combinada en varias filas) ──
    const celdaPrecio = celda('precio');
    const rangoPrecio = rangoDeCelda(rangos, celdaPrecio);
    let paquete: string | null = null;
    let precio: number | null = null;
    if (rangoPrecio && rangoPrecio.filaHasta > rangoPrecio.filaDesde) {
      paquete = `PAQ-${celdaPrecio.master.address}-${rangoPrecio.filaHasta}`;
      const abierto = paquetes.get(paquete) ?? { filas: [], precio: null };
      abierto.filas.push(n);
      if (celdaPrecio.address === celdaPrecio.master.address) {
        precio = leerPrecio(celdaPrecio.value, n, errores);
        abierto.precio = precio;
      }
      paquetes.set(paquete, abierto);
    } else {
      precio = leerPrecio(celdaPrecio.value, n, errores);
      if (precio === null && !errores.some((e) => e.fila === n)) {
        errores.push({ fila: n, mensaje: 'Falta el precio.' });
      }
    }

    filas.push({
      fila: n,
      seccion,
      grupo: texto('grupo') || seccion,
      codigo,
      referencia,
      descripcion: texto('descripcion'),
      precio,
      paquete,
    });
  }

  for (const [etiqueta, p] of paquetes) {
    if (p.filas.length < 2) {
      errores.push({
        fila: p.filas[0] ?? null,
        mensaje: `El paquete ${etiqueta} tiene un solo ítem.`,
      });
    }
    if (p.precio === null && !errores.some((e) => e.fila === p.filas[0])) {
      errores.push({
        fila: p.filas[0] ?? null,
        mensaje: `El paquete ${etiqueta} no tiene precio.`,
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
      const nombre = sinTildes(textoCelda(celda.value));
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

function leerPrecio(valor: ExcelJS.CellValue, fila: number, errores: Problema[]): number | null {
  const texto = textoCelda(valor);
  if (texto === '') return null;
  const numero = numeroCelda(valor);
  if (numero === null) {
    errores.push({ fila, mensaje: `El precio no es un número: "${texto.slice(0, 40)}".` });
    return null;
  }
  if (!Number.isInteger(numero)) {
    errores.push({
      fila,
      mensaje: `El precio tiene decimales (${numero}); se esperan pesos enteros.`,
    });
    return null;
  }
  if (numero <= 0) {
    errores.push({ fila, mensaje: `El precio debe ser mayor que cero (${numero}).` });
    return null;
  }
  return numero;
}

/**
 * (código, referencia) repetido = error: es la clave natural (ADR-003).
 * Código repetido con otra referencia = aviso: pasa en la lista actual (context/12 A1–A2).
 * Sin código = aviso (context/12 A3).
 */
function revisarDuplicados(filas: FilaLista[], errores: Problema[], avisos: Problema[]): void {
  const porClave = new Map<string, number>();
  const porCodigo = new Map<string, FilaLista>();
  for (const f of filas) {
    const clave = `${f.codigo ?? ''}|${sinTildes(f.referencia)}`;
    const previa = porClave.get(clave);
    if (previa !== undefined) {
      errores.push({
        fila: f.fila,
        mensaje: `Código y referencia repetidos (también en la fila ${previa}).`,
      });
    } else {
      porClave.set(clave, f.fila);
    }

    if (f.codigo === null) {
      avisos.push({ fila: f.fila, mensaje: `"${f.referencia}" no tiene código.` });
      continue;
    }
    const otra = porCodigo.get(f.codigo);
    if (otra && previa === undefined) {
      avisos.push({
        fila: f.fila,
        mensaje: `El código ${f.codigo} también está en la fila ${otra.fila} ("${otra.referencia}").`,
      });
    } else if (!otra) {
      porCodigo.set(f.codigo, f);
    }
  }
}
