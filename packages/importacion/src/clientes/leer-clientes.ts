/**
 * Lector de la plantilla de clientes (tarea 2.4). El Excel actual de Interoffice solo trae nombre y
 * lista (context/08), así que los clientes reales se cargan con esta plantilla.
 *
 * - Una hoja visible con el encabezado de `COLUMNAS_CLIENTES` en alguna de las primeras 10 filas.
 *   Las columnas se ubican por su título; las demás hojas (p. ej. INSTRUCCIONES) se ignoran.
 * - Reglas de context/08: NIT con DV (algoritmo DIAN), cédula sin DV, correo obligatorio porque la
 *   lista 2 envía el código de verificación a ese correo.
 *
 * No escribe en la BD. Los mensajes **nunca repiten el documento, el nombre ni el correo** (Ley
 * 1581, docs/03 §9): solo dicen la fila y qué columna revisar.
 */
import { calcularDvNit } from '@interoffice/shared';
import type { CellValue, Worksheet } from 'exceljs';
import { numeroCelda, textoCelda } from '../xlsx/celdas.js';
import {
  abrirLibro,
  comparable,
  hojaConEncabezado,
  type OpcionesLectura,
  type Problema,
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
  /** Solo dígitos, sin DV ni separadores (como en la BD). */
  documento: string;
  /** Solo para NIT. */
  dv: number | null;
  nombre: string;
  /** En minúsculas (como en la BD). */
  correo: string;
  lista: number;
}

export interface ClientesLeidos {
  hoja: string;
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

/** Topes de largo (254 es el máximo de un correo según el RFC 5321). */
export const LARGO_MAXIMO_CLIENTE = { nombre: 200, correo: 254 } as const;

/**
 * Correo en ASCII, sin espacios ni comillas: parte local con los caracteres usuales y dominio con
 * al menos un punto. Solo ASCII para que la minúscula de JS y la de PostgreSQL coincidan (CHECK
 * de la BD).
 */
const CORREO =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

const TITULOS: Record<Columna, readonly string[]> = {
  tipo: [comparable(COLUMNAS_CLIENTES.tipo)],
  tipoDoc: [comparable(COLUMNAS_CLIENTES.tipoDoc)],
  documento: [comparable(COLUMNAS_CLIENTES.documento)],
  dv: [comparable(COLUMNAS_CLIENTES.dv)],
  nombre: [comparable(COLUMNAS_CLIENTES.nombre)],
  correo: [comparable(COLUMNAS_CLIENTES.correo)],
  lista: [comparable(COLUMNAS_CLIENTES.lista)],
};

export async function leerClientes(
  archivo: Uint8Array,
  opciones: OpcionesClientes = {},
): Promise<ClientesLeidos> {
  const { libro, limites } = await abrirLibro(archivo, opciones);
  const { hoja, filaEncabezado, columnas } = hojaConEncabezado(
    libro,
    limites,
    TITULOS,
    `de la plantilla de clientes (${Object.values(COLUMNAS_CLIENTES).join(' | ')})`,
  );
  return leerHoja(hoja, filaEncabezado, columnas, opciones.listas ?? [1, 2]);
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

  for (let n = filaEncabezado + 1; n <= hoja.rowCount; n++) {
    const fila = hoja.getRow(n);
    const valor = (c: Columna): CellValue => fila.getCell(columnas[c]).value;
    const texto = (c: Columna) => textoCelda(valor(c));
    if ((Object.keys(COLUMNAS_CLIENTES) as Columna[]).every((c) => texto(c) === '')) continue;
    if (fila.hidden) {
      avisos.push({ fila: n, mensaje: 'La fila está oculta en Excel y se importa igual.' });
    }
    const error = (mensaje: string) => errores.push({ fila: n, mensaje });
    const antes = errores.length;

    const tipo = TIPOS_CLIENTE[comparable(texto('tipo')).replace(/_/g, ' ')];
    if (!tipo) error('El tipo de cliente debe ser EMPRESA o PERSONA NATURAL.');
    const tipoDoc = TIPOS_DOCUMENTO[comparable(texto('tipoDoc'))];
    if (!tipoDoc) error('El tipo de documento debe ser NIT, CC o CE.');
    if (tipo === 'EMPRESA' && tipoDoc && tipoDoc !== 'NIT') {
      error('Una empresa se identifica con NIT.');
    }

    const { documento, dv } = leerDocumento(valor('documento'), valor('dv'), tipoDoc, error);
    if (tipoDoc && tipoDoc !== 'NIT' && dv !== null) {
      avisos.push({ fila: n, mensaje: `El DV solo aplica al NIT; se ignora para ${tipoDoc}.` });
    }

    const nombre = texto('nombre').replace(/\s+/g, ' ');
    if (!nombre) error('Falta el nombre o razón social.');
    else if (nombre.length > LARGO_MAXIMO_CLIENTE.nombre) {
      error(`El nombre es muy largo (máximo ${LARGO_MAXIMO_CLIENTE.nombre} caracteres).`);
    }

    const correo = texto('correo')
      .replace(/^mailto:/i, '')
      .toLowerCase();
    if (!correo) error('Falta el correo.');
    else if (correo.length > LARGO_MAXIMO_CLIENTE.correo || !CORREO.test(correo)) {
      error('El correo no es válido.');
    }

    const textoLista = textoNumero(valor('lista'));
    const lista = /^\d{1,3}$/.test(textoLista) ? Number(textoLista) : NaN;
    if (!listas.includes(lista)) error(`La lista de precios debe ser ${listas.join(' o ')}.`);

    if (errores.length === antes && tipo && tipoDoc && documento) {
      filas.push({
        fila: n,
        tipo,
        tipoDoc,
        documento,
        dv: tipoDoc === 'NIT' ? dv : null,
        nombre,
        correo,
        lista,
      });
    }
  }

  revisarDuplicados(filas, errores, avisos);
  return { hoja: hoja.name, filas, errores, avisos };
}

/**
 * Número de documento (solo dígitos) y DV. Acepta el NIT con su DV en la misma celda
 * ("800.197.268-4") si la columna DV está vacía.
 */
function leerDocumento(
  valorDocumento: CellValue,
  valorDv: CellValue,
  tipoDoc: TipoDocumento | undefined,
  error: (mensaje: string) => void,
): { documento: string | null; dv: number | null } {
  let documento = textoNumero(valorDocumento).replace(/[.\s,]/g, '');
  let textoDv = textoNumero(valorDv);
  const conGuion = /^(\d+)-(\d)$/.exec(documento);
  if (conGuion && tipoDoc === 'NIT') {
    if (textoDv !== '' && textoDv !== conGuion[2]) {
      error('El DV de la columna DV no coincide con el que trae el número de documento.');
      return { documento: null, dv: null };
    }
    documento = conGuion[1]!;
    textoDv = conGuion[2]!;
  }
  if (!documento) {
    error('Falta el número de documento.');
    return { documento: null, dv: null };
  }
  if (!/^\d{1,15}$/.test(documento)) {
    error('El número de documento debe tener solo dígitos (de 1 a 15), sin letras.');
    return { documento: null, dv: null };
  }

  const dv = textoDv === '' ? null : /^\d$/.test(textoDv) ? Number(textoDv) : NaN;
  if (Number.isNaN(dv)) {
    error('El DV debe ser un solo dígito (0 a 9).');
    return { documento, dv: null };
  }
  if (tipoDoc === 'NIT') {
    if (dv === null) error('Falta el DV del NIT.');
    else if (calcularDvNit(documento) !== dv) {
      error('El DV no corresponde al NIT: revise el número o el DV.');
    }
  }
  return { documento, dv };
}

/** Texto de una celda que debería ser un número entero (Excel guarda los documentos como número). */
function textoNumero(valor: CellValue): string {
  const numero = numeroCelda(valor);
  if (numero !== null) return Number.isSafeInteger(numero) && numero >= 0 ? String(numero) : 'x';
  return textoCelda(valor);
}

/**
 * - Mismo tipo y número de documento (la clave única de la BD) = error.
 * - Mismo número con otro tipo de documento = aviso (p. ej. una persona con CC y con NIT).
 * - Mismo correo en varios clientes = aviso: los códigos de la lista 2 llegan al mismo buzón.
 */
function revisarDuplicados(filas: FilaCliente[], errores: Problema[], avisos: Problema[]): void {
  const porClave = new Map<string, number>();
  const porNumero = new Map<string, number>();
  const porCorreo = new Map<string, number>();
  for (const f of filas) {
    const otra = porClave.get(`${f.tipoDoc}:${f.documento}`);
    if (otra !== undefined) {
      errores.push({
        fila: f.fila,
        mensaje: `El documento está repetido (también en la fila ${otra}).`,
      });
    } else {
      porClave.set(`${f.tipoDoc}:${f.documento}`, f.fila);
      const mismoNumero = porNumero.get(f.documento);
      if (mismoNumero !== undefined) {
        avisos.push({
          fila: f.fila,
          mensaje: `El número de documento también está en la fila ${mismoNumero}, con otro tipo.`,
        });
      } else porNumero.set(f.documento, f.fila);
    }
    const mismoCorreo = porCorreo.get(f.correo);
    if (mismoCorreo !== undefined) {
      avisos.push({
        fila: f.fila,
        mensaje: `El correo también está en la fila ${mismoCorreo}.`,
      });
    } else porCorreo.set(f.correo, f.fila);
  }
  for (const lista of [errores, avisos]) lista.sort((a, b) => (a.fila ?? 0) - (b.fila ?? 0));
}
