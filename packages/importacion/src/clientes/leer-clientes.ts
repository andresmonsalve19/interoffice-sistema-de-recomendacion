/**
 * Lector de la plantilla de clientes (tarea 2.4). El Excel actual de Interoffice solo trae nombre y
 * lista (context/08), así que los clientes reales se cargan con esta plantilla.
 *
 * - Una hoja visible con el encabezado de `COLUMNAS_CLIENTES` en alguna de las primeras 10 filas.
 *   Las columnas se ubican por su título; las demás hojas (p. ej. INSTRUCCIONES) se ignoran, y las
 *   que tienen contenido se avisan.
 * - Reglas de context/08: NIT con DV (algoritmo DIAN), cédula sin DV, correo obligatorio porque la
 *   lista 2 envía el código de verificación a ese correo.
 * - No acepta fórmulas en ninguna celda del libro (se revisa en el XML): lo que se importaría
 *   sería el último resultado que guardó Excel, que puede no ser lo que se ve en pantalla.
 * - Tampoco celdas combinadas ni formatos que ocultan el valor en las columnas de datos, y cada
 *   texto tiene un tope antes de leerlo (`TOPES_CELDA`).
 *
 * No escribe en la BD. Los mensajes **nunca repiten el documento, el nombre ni el correo** (Ley
 * 1581, docs/03 §9): solo dicen la fila y qué columna revisar.
 */
import {
  calcularDvNit,
  esCorreoValido,
  LARGO_MAXIMO_CORREO,
  normalizarCorreo,
  normalizarDocumento,
  tieneInvisibles,
} from '@interoffice/shared';
import type { CellValue, Worksheet } from 'exceljs';
import { formatoMuestraElValor, largoCelda, numeroCelda, textoCelda } from '../xlsx/celdas.js';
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
export const COLUMNAS_CLIENTES = {
  tipo: 'TIPO DE CLIENTE',
  tipoDoc: 'TIPO DE DOCUMENTO',
  documento: 'NÚMERO DE DOCUMENTO',
  dv: 'DV',
  nombre: 'NOMBRE O RAZÓN SOCIAL',
  correo: 'CORREO',
  lista: 'LISTA DE PRECIOS',
} as const;
type Columna = keyof typeof COLUMNAS_CLIENTES;

export type TipoCliente = 'EMPRESA' | 'PERSONA_NATURAL';
export type TipoDocumento = 'NIT' | 'CC' | 'CE';

/** Valores que se aceptan en las columnas de tipo (también los de la lista desplegable). */
export const TIPOS_CLIENTE: Record<string, TipoCliente> = {
  EMPRESA: 'EMPRESA',
  'PERSONA NATURAL': 'PERSONA_NATURAL',
};
export const TIPOS_DOCUMENTO: Record<string, TipoDocumento> = { NIT: 'NIT', CC: 'CC', CE: 'CE' };

export interface FilaCliente {
  fila: number;
  tipo: TipoCliente;
  tipoDoc: TipoDocumento;
  /** Solo dígitos, sin DV, separadores ni ceros a la izquierda (`normalizarDocumento`). */
  documento: string;
  /** Solo para NIT. */
  dv: number | null;
  nombre: string;
  /** Normalizado con `normalizarCorreo` (minúsculas, como en la BD). */
  correo: string;
  lista: number;
}

/** Sin el nombre de la hoja: lo escribe quien arma el archivo y puede traer datos personales. */
export interface ClientesLeidos {
  /**
   * Filas sin errores propios. Si `errores` no está vacío no se importa **nada** (tampoco estas
   * filas): un documento repetido, por ejemplo, deja sus dos filas aquí y un error en `errores`.
   */
  filas: FilaCliente[];
  /** Impiden importar. */
  errores: Problema[];
  /** Se muestran en la vista previa pero no impiden importar. */
  avisos: Problema[];
}

export interface OpcionesClientes extends OpcionesLectura {
  /** Números de las listas que existen (por defecto 1 y 2). */
  listas?: readonly number[];
}

/**
 * Las listas de `OpcionesClientes.listas` y de `plantillaClientes`: enteros distintos de 1 a 999,
 * al menos una. Con una lista vacía, cada fila tendría un error sin solución.
 */
export function revisarListas(listas: readonly number[]): void {
  if (
    listas.length === 0 ||
    new Set(listas).size !== listas.length ||
    !listas.every((l) => Number.isInteger(l) && l > 0 && l < 1000)
  ) {
    throw new RangeError('Las listas deben ser enteros distintos de 1 a 999.');
  }
}

/** El archivo no tiene el formato de la plantilla de clientes. */
export class FormatoClientesError extends FormatoExcelError {
  override readonly name: string = 'FormatoClientesError';
}

/** Topes de largo del nombre (técnico) y del correo (RFC 5321). */
export const LARGO_MAXIMO_CLIENTE = { nombre: 200, correo: LARGO_MAXIMO_CORREO } as const;

const TITULOS: Record<Columna, readonly string[]> = {
  tipo: [comparable(COLUMNAS_CLIENTES.tipo)],
  tipoDoc: [comparable(COLUMNAS_CLIENTES.tipoDoc)],
  documento: [comparable(COLUMNAS_CLIENTES.documento)],
  dv: [comparable(COLUMNAS_CLIENTES.dv)],
  nombre: [comparable(COLUMNAS_CLIENTES.nombre)],
  correo: [comparable(COLUMNAS_CLIENTES.correo)],
  lista: [comparable(COLUMNAS_CLIENTES.lista)],
};

/**
 * Tope de caracteres de cada celda, medido antes de leerla. Va por encima de las reglas de cada
 * campo (nombre ≤ 200, correo ≤ 254), que dan su propio mensaje.
 */
const TOPES_CELDA: Record<Columna, number> = {
  tipo: 64,
  tipoDoc: 64,
  documento: 64,
  dv: 64,
  nombre: 1_000,
  correo: 1_000,
  lista: 64,
};

export async function leerClientes(
  archivo: Uint8Array,
  opciones: OpcionesClientes = {},
): Promise<ClientesLeidos> {
  const listas = opciones.listas ?? [1, 2];
  revisarListas(listas);
  const crearError = (mensaje: string, opcionesError?: ErrorOptions) =>
    new FormatoClientesError(mensaje, opcionesError);
  const { libro, limites } = await abrirLibro(archivo, opciones, { crearError, sinFormulas: true });
  const { hoja, filaEncabezado, columnas, avisos } = hojaConEncabezado(
    libro,
    limites,
    {
      titulos: TITULOS,
      nombres: COLUMNAS_CLIENTES,
      descripcion: `de la plantilla de clientes (${Object.values(COLUMNAS_CLIENTES).join(' | ')})`,
    },
    crearError,
  );
  const leidos = leerHoja(hoja, filaEncabezado, columnas, listas);
  return { ...leidos, avisos: [...avisos, ...leidos.avisos] };
}

/** Documento de una fila, aunque la fila tenga otros errores (para detectar repetidos). */
interface Identidad {
  fila: number;
  tipoDoc: TipoDocumento;
  documento: string;
}

function leerHoja(
  hoja: Worksheet,
  filaEncabezado: number,
  columnas: Record<Columna, number>,
  listas: readonly number[],
): ClientesLeidos {
  const filas: FilaCliente[] = [];
  const errores: Problema[] = [];
  const avisos: Problema[] = [];
  const identidades: Identidad[] = [];
  const correos: { fila: number; correo: string }[] = [];
  const claves = Object.keys(COLUMNAS_CLIENTES) as Columna[];

  for (let n = filaEncabezado + 1; n <= hoja.rowCount; n++) {
    const fila = hoja.getRow(n);
    const error = (mensaje: string) => errores.push({ fila: n, mensaje });
    const aviso = (mensaje: string) => avisos.push({ fila: n, mensaje });
    const celda = (c: Columna) => fila.getCell(columnas[c]);
    // Celdas combinadas primero (no lee los textos): la plantilla no las usa, y una combinada
    // repite el texto de la principal en cada celda del rango.
    const combinadas = claves.filter((c) => celda(c).isMerged);
    if (combinadas.length > 0) {
      if (claves.some((c) => largoCelda(celda(c).value) > 0)) {
        error(`Hay celdas combinadas en ${enumerar(combinadas)}: descombínelas.`);
      }
      continue;
    }
    // Antes de leer los textos: uno enorme no se recorre.
    const muyLarga = columnaMuyLarga(fila, columnas, TOPES_CELDA);
    if (muyLarga) {
      error(
        `El texto de ${COLUMNAS_CLIENTES[muyLarga]} es demasiado largo ` +
          `(máximo ${TOPES_CELDA[muyLarga]} caracteres).`,
      );
      continue;
    }
    const valor = (c: Columna): CellValue => celda(c).value;
    const texto = (c: Columna) => textoCelda(valor(c));
    if (claves.every((c) => texto(c) === '')) continue;
    if (filaOculta(fila)) aviso('La fila está oculta en Excel y se importa igual.');
    const antes = errores.length;
    const conFormato = claves.filter((c) => !formatoMuestraElValor(celda(c).numFmt));
    if (conFormato.length > 0) {
      error(
        `El formato de ${enumerar(conFormato)} puede mostrar en Excel otro valor: ` +
          'use el formato General o Texto.',
      );
    }

    const tipo = TIPOS_CLIENTE[comparable(texto('tipo')).replace(/_/g, ' ')];
    if (!tipo) error('El tipo de cliente debe ser EMPRESA o PERSONA NATURAL.');
    const tipoDoc = TIPOS_DOCUMENTO[comparable(texto('tipoDoc'))];
    if (!tipoDoc) error('El tipo de documento debe ser NIT, CC o CE.');
    if (tipo === 'EMPRESA' && tipoDoc && tipoDoc !== 'NIT') {
      error('Una empresa se identifica con NIT.');
    }

    const { documento, dv } = leerDocumento(valor('documento'), valor('dv'), tipoDoc, error, aviso);
    if (tipoDoc && documento) identidades.push({ fila: n, tipoDoc, documento });

    const nombre = texto('nombre').replace(/\s+/g, ' ');
    if (!nombre) error('Falta el nombre o razón social.');
    else if (nombre.length > LARGO_MAXIMO_CLIENTE.nombre) {
      error(`El nombre es muy largo (máximo ${LARGO_MAXIMO_CLIENTE.nombre} caracteres).`);
    } else if (tieneInvisibles(nombre)) {
      error('El nombre tiene caracteres invisibles (de control o de formato); escríbalo de nuevo.');
    }

    const correo = normalizarCorreo(texto('correo'));
    if (!correo) error('Falta el correo.');
    else if (!esCorreoValido(correo)) error('El correo no es válido.');
    else correos.push({ fila: n, correo });

    const textoLista = textoEntero(valor('lista'));
    const lista = /^\d{1,3}$/.test(textoLista) ? Number(textoLista) : NaN;
    if (!listas.includes(lista))
      error(`La lista de precios debe ser ${unir(listas.map(String), 'o')}.`);

    if (errores.length === antes && tipo && tipoDoc && documento) {
      filas.push({ fila: n, tipo, tipoDoc, documento, dv, nombre, correo, lista });
    }
  }

  revisarRepetidos(identidades, correos, errores, avisos);
  for (const problemas of [errores, avisos]) {
    problemas.sort((a, b) => (a.fila ?? 0) - (b.fila ?? 0));
  }
  return { filas, errores, avisos };
}

/** "CORREO", "DV y CORREO", "TIPO DE CLIENTE, DV y CORREO". */
function enumerar(columnas: readonly Columna[]): string {
  return unir(columnas.map((c) => COLUMNAS_CLIENTES[c]));
}

/**
 * Número de documento normalizado (`normalizarDocumento`) y DV. Para NIT acepta el DV en la misma
 * celda ("800.197.268-4") si la columna DV está vacía o trae el mismo dígito. Devuelve el
 * documento aunque el DV tenga un error, para poder detectar repetidos.
 */
function leerDocumento(
  valorDocumento: CellValue,
  valorDv: CellValue,
  tipoDoc: TipoDocumento | undefined,
  error: (mensaje: string) => void,
  aviso: (mensaje: string) => void,
): { documento: string | null; dv: number | null } {
  const numero = numeroCelda(valorDocumento);
  if (numero !== null && !(Number.isSafeInteger(numero) && numero > 0)) {
    error('El número de documento debe ser un entero positivo, sin decimales.');
    return { documento: null, dv: null };
  }
  let texto = numero !== null ? String(numero) : textoCelda(valorDocumento);
  let textoDv = textoEntero(valorDv);
  const conGuion = tipoDoc === 'NIT' ? /^([^-]+)-\s*(\d)$/.exec(texto) : null;
  if (conGuion) {
    if (textoDv !== '' && textoDv !== conGuion[2]) {
      error('El DV de la columna DV no coincide con el que trae el número de documento.');
      return { documento: null, dv: null };
    }
    texto = conGuion[1]!;
    textoDv = conGuion[2]!;
  }
  if (!texto) {
    error('Falta el número de documento.');
    return { documento: null, dv: null };
  }
  const documento = normalizarDocumento(texto);
  if (!documento) {
    error('El número de documento debe tener de 1 a 15 dígitos, sin letras ni guiones.');
    return { documento: null, dv: null };
  }

  if (tipoDoc !== 'NIT') {
    // Cualquier cosa en el DV de una cédula ("N/A", "-", un dígito) se ignora con un aviso.
    if (tipoDoc && textoDv !== '') aviso(`El DV solo aplica al NIT; se ignora para ${tipoDoc}.`);
    return { documento, dv: null };
  }
  if (textoDv === '') {
    error('Falta el DV del NIT.');
    return { documento, dv: null };
  }
  if (!/^\d$/.test(textoDv)) {
    error('El DV debe ser un solo dígito (0 a 9).');
    return { documento, dv: null };
  }
  const dv = Number(textoDv);
  if (calcularDvNit(documento) !== dv) {
    error('El DV no corresponde al NIT: revise el número o el DV.');
  }
  return { documento, dv };
}

/** Texto de una celda que debería ser un entero (Excel guarda los números sin formato de texto). */
function textoEntero(valor: CellValue): string {
  const numero = numeroCelda(valor);
  return numero !== null ? String(numero) : textoCelda(valor);
}

/**
 * Se revisan todas las filas con un documento legible, aunque tengan otros errores, para que un
 * repetido no aparezca recién después de corregir lo demás.
 * - Mismo tipo y número de documento (la clave única de la BD) = error.
 * - Mismo número con otro tipo de documento = aviso (p. ej. una persona con CC y con NIT).
 * - Mismo correo en varios clientes = aviso: los códigos de la lista 2 llegan al mismo buzón.
 */
function revisarRepetidos(
  identidades: Identidad[],
  correos: { fila: number; correo: string }[],
  errores: Problema[],
  avisos: Problema[],
): void {
  const porClave = new Map<string, number>();
  const porNumero = new Map<string, number>();
  for (const { fila, tipoDoc, documento } of identidades) {
    const otra = porClave.get(`${tipoDoc}:${documento}`);
    if (otra !== undefined) {
      errores.push({ fila, mensaje: `El documento está repetido (también en la fila ${otra}).` });
      continue;
    }
    porClave.set(`${tipoDoc}:${documento}`, fila);
    const mismoNumero = porNumero.get(documento);
    if (mismoNumero !== undefined) {
      avisos.push({
        fila,
        mensaje: `El número de documento también está en la fila ${mismoNumero}, con otro tipo.`,
      });
    } else porNumero.set(documento, fila);
  }
  const porCorreo = new Map<string, number>();
  for (const { fila, correo } of correos) {
    const otra = porCorreo.get(correo);
    if (otra !== undefined) {
      avisos.push({ fila, mensaje: `El correo también está en la fila ${otra}.` });
    } else porCorreo.set(correo, fila);
  }
}
