/**
 * Lector de la plantilla de stock (tarea 2.5). Interoffice no tiene hoy un Excel de stock: el
 * stock real se carga con esta plantilla (context/09).
 *
 * - Una hoja visible con el encabezado de `COLUMNAS_STOCK` en alguna de las primeras 10 filas; las
 *   demás hojas se ignoran (las que tienen contenido se avisan).
 * - Cada fila identifica el producto por código y referencia, la misma clave natural de la lista
 *   y de la BD (ADR-003). Los adicionales sin código (context/12 A3) van solo con la referencia.
 * - Las reglas del estado son las de context/09 y los CHECK de la BD: DISPONIBLE con stock mayor
 *   que 0, AGOTADO con stock 0, NO_APLICA sin stock y PROXIMAMENTE con stock (0 o más). La fecha
 *   DISPONIBLE DESDE es para PROXIMAMENTE: con otro estado se importa con un aviso, y sin ella
 *   PROXIMAMENTE también es un aviso; el admin la corrige después (context/12 B18 y B19).
 * - Igual que en clientes: sin fórmulas en el libro, sin celdas combinadas y sin formatos que
 *   muestren en Excel otro valor del que se importa.
 *
 * No escribe en la BD. Para saber si cada fila corresponde a un producto existente, ver
 * `cruzarStock`.
 */
import { claveProducto, normalizarCodigo, normalizarEspacios } from '@interoffice/db/normalizacion';
import { LARGO_MAXIMO_NOTA_STOCK, STOCK_MAXIMO, tieneInvisibles } from '@interoffice/shared';
import type { Cell, CellValue, Worksheet } from 'exceljs';
import {
  FECHA_CORTA_REGIONAL,
  formatoDeFechaValido,
  formatoMuestraElValor,
  largoCelda,
  numeroCelda,
  problemaDeClave,
  sinHipervinculo,
  textoCelda,
  tipoDeValor,
  type TipoDeValor,
} from '../xlsx/celdas.js';
import {
  abrirLibro,
  columnaMuyLarga,
  comparable,
  filaOculta,
  FormatoExcelError,
  hojaConEncabezado,
  type OpcionesLectura,
  type Problema,
  unir,
} from '../xlsx/libro.js';

/** Títulos de la plantilla (se comparan sin tildes ni mayúsculas). */
export const COLUMNAS_STOCK = {
  codigo: 'CODIGO',
  referencia: 'REFERENCIA',
  stock: 'STOCK',
  estado: 'ESTADO',
  disponibleDesde: 'DISPONIBLE DESDE',
  nota: 'NOTA',
} as const;
type Columna = keyof typeof COLUMNAS_STOCK;

/** Estados de context/09 (enum `EstadoProducto` de la BD). */
export const ESTADOS_STOCK = ['DISPONIBLE', 'AGOTADO', 'PROXIMAMENTE', 'NO_APLICA'] as const;
export type EstadoStock = (typeof ESTADOS_STOCK)[number];

export interface FilaStock {
  fila: number;
  /** null en los adicionales sin código (context/12 A3). */
  codigo: string | null;
  referencia: string;
  /** null solo con NO_APLICA. */
  stock: number | null;
  estado: EstadoStock;
  /**
   * AAAA-MM-DD o null. Puede venir con cualquier estado (context/12 B18), pero el asesor solo la
   * usa con PROXIMAMENTE.
   */
  disponibleDesde: string | null;
  nota: string | null;
}

export interface StockLeido {
  /** Filas sin errores propios. Si `errores` no está vacío no se importa nada. */
  filas: FilaStock[];
  /** Impiden importar. */
  errores: Problema[];
  /** Se muestran en la vista previa pero no impiden importar. */
  avisos: Problema[];
}

export interface OpcionesStock extends OpcionesLectura {
  /** Fecha de hoy (AAAA-MM-DD) para avisar las fechas pasadas; por defecto, hoy en Colombia. */
  hoy?: string;
}

/** El archivo no tiene el formato de la plantilla de stock. */
export class FormatoStockError extends FormatoExcelError {
  override readonly name: string = 'FormatoStockError';
}

/** Los mismos topes del CRUD del admin (`@interoffice/shared`). */
export { STOCK_MAXIMO };
/** Topes de largo (la referencia, igual que en la lista; la nota, la del CRUD). */
export const LARGO_MAXIMO_STOCK = { referencia: 200, nota: LARGO_MAXIMO_NOTA_STOCK } as const;

const TITULOS: Record<Columna, readonly string[]> = {
  codigo: [comparable(COLUMNAS_STOCK.codigo)],
  referencia: [comparable(COLUMNAS_STOCK.referencia), 'RFERENCIA'],
  stock: [comparable(COLUMNAS_STOCK.stock)],
  estado: [comparable(COLUMNAS_STOCK.estado)],
  disponibleDesde: [comparable(COLUMNAS_STOCK.disponibleDesde)],
  nota: [comparable(COLUMNAS_STOCK.nota)],
};

/** Tope de caracteres de cada celda, medido antes de leerla. */
const TOPES_CELDA: Record<Columna, number> = {
  codigo: 200,
  referencia: 1_000,
  stock: 64,
  estado: 64,
  disponibleDesde: 64,
  nota: 2_000,
};

export async function leerStock(
  archivo: Uint8Array,
  opciones: OpcionesStock = {},
): Promise<StockLeido> {
  const hoy = opciones.hoy ?? hoyEnColombia();
  revisarHoy(hoy);
  const crearError = (mensaje: string, opcionesError?: ErrorOptions) =>
    new FormatoStockError(mensaje, opcionesError);
  const { libro, limites } = await abrirLibro(archivo, opciones, { crearError, sinFormulas: true });
  const { hoja, filaEncabezado, columnas, avisos } = hojaConEncabezado(
    libro,
    limites,
    {
      titulos: TITULOS,
      nombres: COLUMNAS_STOCK,
      descripcion: `de la plantilla de stock (${Object.values(COLUMNAS_STOCK).join(' | ')})`,
    },
    crearError,
  );
  const leidos = leerHoja(hoja, filaEncabezado, columnas, hoy);
  return { ...leidos, avisos: [...avisos, ...leidos.avisos] };
}

/** `OpcionesStock.hoy` (AAAA-MM-DD): una fecha mal escrita compararía mal como texto. */
export function revisarHoy(hoy: string): void {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(hoy);
  const fecha = m && new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (!fecha || fecha.toISOString().slice(0, 10) !== hoy) {
    throw new RangeError('hoy debe ser una fecha AAAA-MM-DD.');
  }
}

/** Qué puede guardar cada columna; lo demás es un error de la fila. */
const TIPOS_ACEPTADOS: Record<Columna, readonly TipoDeValor[]> = {
  codigo: ['vacio', 'texto', 'numero'],
  referencia: ['vacio', 'texto', 'numero'],
  stock: ['vacio', 'texto', 'numero'],
  estado: ['vacio', 'texto'],
  // Un número (fecha de Excel sin formato) llega a leerFecha, que da el mensaje de la fecha.
  disponibleDesde: ['vacio', 'texto', 'fecha', 'numero'],
  nota: ['vacio', 'texto'],
};

/** Fecha de hoy en Bogotá (AAAA-MM-DD). */
export function hoyEnColombia(ahora = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(ahora);
}

function leerHoja(
  hoja: Worksheet,
  filaEncabezado: number,
  columnas: Record<Columna, number>,
  hoy: string,
): StockLeido {
  const filas: FilaStock[] = [];
  const errores: Problema[] = [];
  const avisos: Problema[] = [];
  const claves: { fila: number; clave: string }[] = [];
  const nombresColumnas = Object.keys(COLUMNAS_STOCK) as Columna[];

  for (let n = filaEncabezado + 1; n <= hoja.rowCount; n++) {
    const fila = hoja.getRow(n);
    const error = (mensaje: string) => errores.push({ fila: n, mensaje });
    const aviso = (mensaje: string) => avisos.push({ fila: n, mensaje });
    const celda = (c: Columna) => fila.getCell(columnas[c]);

    // Celdas combinadas primero (no lee los textos): la plantilla no las usa.
    const combinadas = nombresColumnas.filter((c) => celda(c).isMerged);
    if (combinadas.length > 0) {
      if (nombresColumnas.some((c) => largoCelda(celda(c).value) > 0)) {
        error(`Hay celdas combinadas en ${enumerar(combinadas)}: descombínelas.`);
      }
      continue;
    }
    const muyLarga = columnaMuyLarga(fila, columnas, TOPES_CELDA);
    if (muyLarga) {
      error(
        `El texto de ${COLUMNAS_STOCK[muyLarga]} es demasiado largo ` +
          `(máximo ${TOPES_CELDA[muyLarga]} caracteres).`,
      );
      continue;
    }
    const texto = (c: Columna) => textoCelda(celda(c).value);
    if (nombresColumnas.every((c) => texto(c) === '')) continue;
    if (filaOculta(fila)) aviso('La fila está oculta en Excel y se importa igual.');
    const antes = errores.length;

    // Un error de Excel (#N/A, #REF!) se leería como celda vacía: un CODIGO #N/A pasaba por un
    // adicional sin código (auditoría de la 2.5). Tampoco fechas o lógicos donde no van.
    const tipos = nombresColumnas.map((c) => [c, tipoDeValor(celda(c).value)] as const);
    const conErrorExcel = tipos.filter(([, t]) => t === 'error').map(([c]) => c);
    if (conErrorExcel.length > 0) {
      error(`Hay un error de Excel (#N/A, #REF!…) en ${enumerar(conErrorExcel)}: corríjalo.`);
      continue;
    }
    const conOtroTipo = tipos.filter(([c, t]) => !TIPOS_ACEPTADOS[c].includes(t)).map(([c]) => c);
    if (conOtroTipo.length > 0) {
      error(
        `${enumerar(conOtroTipo)} ${conOtroTipo.length > 1 ? 'tienen' : 'tiene'} un tipo de ` +
          'dato que no corresponde (una fecha, VERDADERO/FALSO o un número donde va texto).',
      );
      continue;
    }

    // ── Producto ──
    const conFormato = nombresColumnas.filter((c) => !formatoAceptado(c, celda(c)));
    if (conFormato.length > 0) {
      error(
        `El formato de ${enumerar(conFormato)} puede mostrar en Excel otro valor: ` +
          'use el formato General o Texto (y uno de fecha completa en DISPONIBLE DESDE).',
      );
      continue;
    }
    const conDecimales = (['codigo', 'referencia'] as const).filter(
      (c) => problemaDeClave(celda(c)) === 'numero',
    );
    if (conDecimales.length > 0) {
      error(
        `${enumerar(conDecimales)} ${conDecimales.length > 1 ? 'deben' : 'debe'} ser un número ` +
          'entero de hasta 11 cifras o un texto.',
      );
      continue;
    }
    const codigo = normalizarCodigo(texto('codigo'));
    const referencia = normalizarEspacios(texto('referencia'));
    // Se repiten en los mensajes del cruce y en la vista previa: un ESC o un U+202E falsearía la
    // terminal o el texto que se ve (auditoría de la 2.5).
    if (tieneInvisibles(`${codigo ?? ''}${referencia}`)) {
      error(
        'El código o la referencia tiene caracteres invisibles (de control o de formato); ' +
          'escríbalo de nuevo.',
      );
      continue;
    }
    if (!referencia) error('Falta la referencia.');
    else if (referencia.length > LARGO_MAXIMO_STOCK.referencia) {
      error(`La referencia es muy larga (máximo ${LARGO_MAXIMO_STOCK.referencia} caracteres).`);
    } else claves.push({ fila: n, clave: claveProducto(codigo, referencia) });

    // ── Estado, stock y fecha ──
    const estado = leerEstado(texto('estado'));
    if (!estado) error(`El estado debe ser ${unir(ESTADOS_STOCK, 'o')}.`);
    const stock = leerCantidad(celda('stock').value, error);
    const fecha = leerFecha(celda('disponibleDesde').value, error);
    if (estado && stock !== undefined) revisarEstado(estado, stock, error);
    // Solo si es una fecha de verdad (un texto se ve tal cual).
    if (
      fecha &&
      sinHipervinculo(celda('disponibleDesde').value) instanceof Date &&
      celda('disponibleDesde').numFmt === FECHA_CORTA_REGIONAL
    ) {
      aviso(
        `DISPONIBLE DESDE usa la fecha corta del equipo (en Excel en inglés se ve mes/día): ` +
          `se importa ${fecha}. Mejor use el formato AAAA-MM-DD de la plantilla.`,
      );
    }
    // context/12 B18 y B19: la fila se importa igual y el admin corrige la fecha si hace falta.
    if (estado && fecha) {
      if (estado !== 'PROXIMAMENTE') {
        aviso(
          `DISPONIBLE DESDE es para PROXIMAMENTE: con ${estado} la fecha se importa, pero el ` +
            'asesor no la usa. Bórrela en el admin si sobra.',
        );
      } else if (fecha < hoy) aviso(`La fecha de DISPONIBLE DESDE (${fecha}) ya pasó.`);
    }
    if (estado === 'PROXIMAMENTE' && fecha === null) {
      aviso(
        'PROXIMAMENTE sin fecha en DISPONIBLE DESDE: el asesor no dirá cuándo llega. ' +
          'Puede ponerla en el admin.',
      );
    }

    const nota = texto('nota').replace(/\s+/g, ' ');
    if (nota.length > LARGO_MAXIMO_STOCK.nota) {
      error(`La nota es muy larga (máximo ${LARGO_MAXIMO_STOCK.nota} caracteres).`);
    } else if (tieneInvisibles(nota)) {
      error('La nota tiene caracteres invisibles (de control o de formato); escríbala de nuevo.');
    }

    if (errores.length === antes && estado && stock !== undefined && fecha !== undefined) {
      filas.push({
        fila: n,
        codigo,
        referencia,
        stock,
        estado,
        disponibleDesde: fecha,
        nota: nota || null,
      });
    }
  }

  revisarRepetidos(claves, errores);
  for (const problemas of [errores, avisos]) {
    problemas.sort((a, b) => (a.fila ?? 0) - (b.fila ?? 0));
  }
  return { filas, errores, avisos };
}

/** Código y referencia como en la lista; la fecha con un formato que la muestra completa. */
function formatoAceptado(columna: Columna, celda: Cell): boolean {
  if (columna === 'codigo' || columna === 'referencia') return problemaDeClave(celda) !== 'formato';
  // Un formato de fecha no cambia un texto (no tiene sección de texto): "2027-02-01" escrito
  // como texto en la columna con formato de fecha de la plantilla se ve igual.
  if (
    columna === 'disponibleDesde' &&
    (formatoDeFechaValido(celda.numFmt) || celda.numFmt === FECHA_CORTA_REGIONAL)
  ) {
    return true;
  }
  if (celda.value instanceof Date) return false;
  return formatoMuestraElValor(celda.numFmt);
}

/** "STOCK", "STOCK y ESTADO", "CODIGO, STOCK y ESTADO". */
function enumerar(columnas: readonly Columna[]): string {
  return unir(columnas.map((c) => COLUMNAS_STOCK[c]));
}

/** Acepta tildes, minúsculas y espacios en vez de "_" ("Próximamente", "no aplica"). */
function leerEstado(texto: string): EstadoStock | null {
  const valor = comparable(texto).replace(/ /g, '_');
  return (ESTADOS_STOCK as readonly string[]).includes(valor) ? (valor as EstadoStock) : null;
}

/** Stock: entero de 0 a STOCK_MAXIMO, null si está vacío, undefined si tiene un error. */
function leerCantidad(
  valor: CellValue,
  error: (mensaje: string) => void,
): number | null | undefined {
  const numero = numeroCelda(valor);
  const texto = textoCelda(valor);
  if (numero === null && texto === '') return null;
  const stock = numero ?? (/^\d{1,10}$/.test(texto) ? Number(texto) : NaN);
  if (!Number.isInteger(stock) || stock < 0 || stock > STOCK_MAXIMO) {
    error('El stock debe ser un número entero, 0 o mayor.');
    return undefined;
  }
  return stock;
}

/** Las reglas de context/09, que la BD también exige con CHECK. */
function revisarEstado(
  estado: EstadoStock,
  stock: number | null,
  error: (mensaje: string) => void,
): void {
  if (estado === 'NO_APLICA') {
    if (stock !== null) error('Con el estado NO_APLICA el stock va vacío.');
    return;
  }
  if (stock === null) {
    error(
      estado === 'DISPONIBLE'
        ? 'Falta el stock: con DISPONIBLE debe ser mayor que 0.'
        : estado === 'AGOTADO'
          ? 'Falta el stock: con AGOTADO debe ser 0.'
          : 'Falta el stock: con PROXIMAMENTE debe ser 0 o mayor.',
    );
  } else if (estado === 'DISPONIBLE' && stock === 0) {
    error('Con el estado DISPONIBLE el stock debe ser mayor que 0; si no hay, use AGOTADO.');
  } else if (estado === 'AGOTADO' && stock > 0) {
    error('Con el estado AGOTADO el stock debe ser 0; si hay unidades, use DISPONIBLE.');
  }
}

/**
 * DISPONIBLE DESDE: una fecha de Excel (sin hora) o un texto AAAA-MM-DD. Devuelve AAAA-MM-DD,
 * null si está vacía o undefined si tiene un error. Un número suelto se rechaza: es una fecha de
 * Excel sin formato y en pantalla se ve como 46419.
 */
function leerFecha(celda: CellValue, error: (mensaje: string) => void): string | null | undefined {
  // Con hipervínculo, exceljs envuelve la fecha: sin esto, una hora se truncaba sin error.
  const valor = sinHipervinculo(celda);
  const invalida = () => {
    error('DISPONIBLE DESDE debe ser una fecha (AAAA-MM-DD) entre 2000 y 2100.');
    return undefined;
  };
  if (valor instanceof Date) {
    if (Number.isNaN(valor.getTime()) || valor.getTime() % 86_400_000 !== 0) return invalida();
    return enRango(valor.toISOString().slice(0, 10)) ?? invalida();
  }
  const texto = textoCelda(valor);
  if (texto === '') return null;
  if (numeroCelda(valor) !== null) return invalida();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto);
  if (!m) return invalida();
  const fecha = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  // 2027-02-30 se corre a marzo: no es una fecha del calendario.
  if (fecha.toISOString().slice(0, 10) !== texto) return invalida();
  return enRango(texto) ?? invalida();
}

function enRango(fecha: string): string | null {
  return fecha >= '2000-01-01' && fecha <= '2100-12-31' ? fecha : null;
}

/** El mismo producto (código y referencia, con la clave de la BD) en dos filas = error. */
function revisarRepetidos(claves: { fila: number; clave: string }[], errores: Problema[]): void {
  const vistas = new Map<string, number>();
  for (const { fila, clave } of claves) {
    const otra = vistas.get(clave);
    if (otra !== undefined) {
      errores.push({ fila, mensaje: `El producto está repetido (también en la fila ${otra}).` });
    } else vistas.set(clave, fila);
  }
}
