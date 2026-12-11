/**
 * El ZIP del .xlsx: se lee con reglas estrictas (EOCD al final exacto, directorio central
 * coherente, mismo nombre en el encabezado local, sin ZIP64, cifrado ni campos de ruta
 * alternativos), cada parte se descomprime DE VERDAD con un tope y se comprueban su tamaño y su
 * CRC32, y solo se aceptan las partes de una lista blanca (sin macros, ActiveX ni objetos OLE).
 * Al final se arma un ZIP nuevo, sin comprimir, solo con las partes revisadas.
 */
import { crc32, inflateRawSync } from 'node:zlib';
import { ArchivoInvalidoError, danado } from './errores.js';
import { LIMITES_XLSX, type LimitesXlsx } from './limites.js';

/** Partes permitidas: las que produce Excel en un libro de datos. Distingue mayúsculas. */
const PARTES_PERMITIDAS: readonly RegExp[] = [
  /^\[Content_Types\]\.xml$/,
  /^_rels\/\.rels$/,
  /^docProps\/(app|core|custom)\.xml$/,
  /^docProps\/thumbnail\.(jpeg|jpg|png|emf|wmf)$/,
  /^customXml\/(item|itemProps)\d+\.xml$/,
  /^customXml\/_rels\/item\d+\.xml\.rels$/,
  /^xl\/(workbook|styles|sharedStrings|calcChain|metadata)\.xml$/,
  /^xl\/_rels\/workbook\.xml\.rels$/,
  /^xl\/theme\/theme\d+\.xml$/,
  /^xl\/worksheets\/sheet\d+\.xml$/,
  /^xl\/worksheets\/_rels\/sheet\d+\.xml\.rels$/,
  /^xl\/drawings\/(drawing\d+\.xml|vmlDrawing\d+\.vml)$/,
  /^xl\/drawings\/_rels\/(drawing\d+\.xml|vmlDrawing\d+\.vml)\.rels$/,
  /^xl\/media\/image\d+\.(png|jpeg|jpg|gif|emf|wmf)$/,
  /^xl\/printerSettings\/printerSettings\d+\.bin$/,
  /^xl\/externalLinks\/externalLink\d+\.xml$/,
  /^xl\/externalLinks\/_rels\/externalLink\d+\.xml\.rels$/,
  /^xl\/comments\d+\.xml$/,
  /^xl\/tables\/table\d+\.xml$/,
  /^xl\/persons\/person\.xml$/,
  /^xl\/threadedComments\/threadedComment\d+\.xml$/,
];

const FIRMA_LOCAL = 0x04034b50;
const FIRMA_DIRECTORIO = 0x02014b50;
const FIRMA_EOCD = 0x06054b50;
const FIRMA_ZIP64_LOCALIZADOR = 0x07064b50;
/** Campos extra que cambian la ruta o los tamaños: ZIP64 (0x0001) y Unicode Path (0x7075). */
const EXTRAS_PROHIBIDOS = new Set([0x0001, 0x7075]);

/** Lee y descomprime las partes del ZIP con las reglas estrictas descritas arriba. */
export function extraerPartes(
  archivo: Uint8Array,
  limites: LimitesXlsx = LIMITES_XLSX,
): Map<string, Uint8Array> {
  if (archivo.byteLength === 0) throw new ArchivoInvalidoError('El archivo está vacío.');
  if (archivo.byteLength > limites.bytesMaximos) {
    throw new ArchivoInvalidoError(
      `El archivo supera el máximo de ${Math.round(limites.bytesMaximos / 1024 / 1024)} MB.`,
    );
  }
  const vista = new DataView(archivo.buffer, archivo.byteOffset, archivo.byteLength);
  if (archivo.byteLength < 22 || vista.getUint32(0, true) !== FIRMA_LOCAL) {
    throw new ArchivoInvalidoError('No es un archivo .xlsx (Excel 2007 o posterior).');
  }

  const eocd = buscarFinDelDirectorio(vista);
  if (eocd < 0) throw danado('ZIP incompleto');
  if (eocd >= 20 && vista.getUint32(eocd - 20, true) === FIRMA_ZIP64_LOCALIZADOR) {
    throw new ArchivoInvalidoError('El archivo .xlsx usa ZIP64, que no se acepta.');
  }
  const entradas = vista.getUint16(eocd + 10, true);
  const tamanoDirectorio = vista.getUint32(eocd + 12, true);
  const inicioDirectorio = vista.getUint32(eocd + 16, true);
  if (
    vista.getUint16(eocd + 4, true) !== 0 ||
    vista.getUint16(eocd + 6, true) !== 0 ||
    vista.getUint16(eocd + 8, true) !== entradas
  ) {
    throw danado('ZIP en varios volúmenes');
  }
  if (inicioDirectorio + tamanoDirectorio !== eocd) throw danado('directorio central');
  if (entradas > limites.entradasMaximas) {
    throw new ArchivoInvalidoError('El archivo .xlsx tiene demasiadas partes internas.');
  }

  const partes = new Map<string, Uint8Array>();
  const vistos = new Set<string>();
  let total = 0;
  let pos = inicioDirectorio;
  for (let i = 0; i < entradas; i++) {
    if (pos + 46 > eocd || vista.getUint32(pos, true) !== FIRMA_DIRECTORIO) {
      throw danado('directorio central');
    }
    const banderas = vista.getUint16(pos + 8, true);
    const metodo = vista.getUint16(pos + 10, true);
    const crc = vista.getUint32(pos + 16, true);
    const comprimido = vista.getUint32(pos + 20, true);
    const descomprimido = vista.getUint32(pos + 24, true);
    const largoNombre = vista.getUint16(pos + 28, true);
    const largoExtra = vista.getUint16(pos + 30, true);
    const largoComentario = vista.getUint16(pos + 32, true);
    const local = vista.getUint32(pos + 42, true);
    const finNombre = pos + 46 + largoNombre;
    const siguiente = finNombre + largoExtra + largoComentario;
    if (siguiente > eocd) throw danado('directorio central');

    // Bits 0 y 6: cifrado.
    if (banderas & 0x41) {
      throw new ArchivoInvalidoError('El archivo está protegido con contraseña: no se acepta.');
    }
    if (metodo !== 0 && metodo !== 8) throw danado('compresión no soportada');
    if (vista.getUint16(pos + 34, true) !== 0) throw danado('ZIP en varios volúmenes');
    revisarExtras(vista, finNombre, largoExtra);

    const bytesNombre = archivo.subarray(pos + 46, finNombre);
    const nombre = nombreSeguro(bytesNombre);
    const clave = nombre.toLowerCase();
    if (vistos.has(clave)) throw danado(`parte repetida: ${mostrarParte(nombre)}`);
    vistos.add(clave);
    // Algunas herramientas (no Excel) guardan carpetas como entradas vacías: se aceptan y se omiten.
    const carpeta = nombre.endsWith('/');
    if (carpeta && (comprimido !== 0 || descomprimido !== 0)) throw danado('carpeta con datos');
    if (!carpeta && !PARTES_PERMITIDAS.some((p) => p.test(nombre))) {
      throw new ArchivoInvalidoError(
        `El archivo tiene una parte que no se acepta (${mostrarParte(nombre)}): guárdelo como ` +
          '"Libro de Excel (.xlsx)", sin macros ni objetos incrustados.',
      );
    }

    total += descomprimido;
    if (total > limites.bytesDescomprimidosMaximos) {
      throw new ArchivoInvalidoError(
        'El contenido del archivo es demasiado grande al descomprimirlo.',
      );
    }

    // Encabezado local: mismo método y mismo nombre que el directorio central.
    if (local + 30 > inicioDirectorio || vista.getUint32(local, true) !== FIRMA_LOCAL) {
      throw danado('encabezado local');
    }
    const largoNombreLocal = vista.getUint16(local + 26, true);
    const largoExtraLocal = vista.getUint16(local + 28, true);
    if (vista.getUint16(local + 8, true) !== metodo || largoNombreLocal !== largoNombre) {
      throw danado('encabezado local');
    }
    if (!iguales(archivo.subarray(local + 30, local + 30 + largoNombre), bytesNombre)) {
      throw danado('encabezado local');
    }
    revisarExtras(vista, local + 30 + largoNombre, largoExtraLocal);
    const inicioDatos = local + 30 + largoNombre + largoExtraLocal;
    if (inicioDatos + comprimido > inicioDirectorio) throw danado('datos fuera de rango');

    const datos = descomprimir(
      archivo.subarray(inicioDatos, inicioDatos + comprimido),
      metodo,
      descomprimido,
    );
    if (datos.byteLength !== descomprimido || crc32(datos) >>> 0 !== crc) {
      throw danado(`contenido de ${mostrarParte(nombre)}`);
    }
    if (!carpeta) partes.set(nombre, datos);
    pos = siguiente;
  }
  if (pos !== eocd) throw danado('directorio central');
  return partes;
}

/** ZIP sin comprimir (método 0) con las partes dadas, en el mismo orden. */
export function armarZip(partes: Map<string, Uint8Array>): ArrayBuffer {
  const codificador = new TextEncoder();
  const items = [...partes].map(([nombre, datos]) => ({
    nombre: codificador.encode(nombre),
    datos,
    crc: crc32(datos) >>> 0,
  }));
  const tamanoLocales = items.reduce((s, i) => s + 30 + i.nombre.length + i.datos.length, 0);
  const tamanoDirectorio = items.reduce((s, i) => s + 46 + i.nombre.length, 0);
  const salida = new Uint8Array(tamanoLocales + tamanoDirectorio + 22);
  const v = new DataView(salida.buffer);

  let pos = 0;
  const posiciones: number[] = [];
  for (const i of items) {
    posiciones.push(pos);
    v.setUint32(pos, FIRMA_LOCAL, true);
    v.setUint16(pos + 4, 20, true);
    v.setUint32(pos + 14, i.crc, true);
    v.setUint32(pos + 18, i.datos.length, true);
    v.setUint32(pos + 22, i.datos.length, true);
    v.setUint16(pos + 26, i.nombre.length, true);
    salida.set(i.nombre, pos + 30);
    salida.set(i.datos, pos + 30 + i.nombre.length);
    pos += 30 + i.nombre.length + i.datos.length;
  }
  items.forEach((i, n) => {
    v.setUint32(pos, FIRMA_DIRECTORIO, true);
    v.setUint16(pos + 4, 20, true);
    v.setUint16(pos + 6, 20, true);
    v.setUint32(pos + 16, i.crc, true);
    v.setUint32(pos + 20, i.datos.length, true);
    v.setUint32(pos + 24, i.datos.length, true);
    v.setUint16(pos + 28, i.nombre.length, true);
    v.setUint32(pos + 42, posiciones[n]!, true);
    salida.set(i.nombre, pos + 46);
    pos += 46 + i.nombre.length;
  });
  v.setUint32(pos, FIRMA_EOCD, true);
  v.setUint16(pos + 8, items.length, true);
  v.setUint16(pos + 10, items.length, true);
  v.setUint32(pos + 12, tamanoDirectorio, true);
  v.setUint32(pos + 16, tamanoLocales, true);
  return salida.buffer;
}

/**
 * Registro "End of Central Directory": debe cerrar el archivo exactamente (con su comentario).
 * Así no se acepta un EOCD falso escondido en el comentario ni bytes de más al final.
 */
function buscarFinDelDirectorio(vista: DataView): number {
  const minimo = Math.max(0, vista.byteLength - 22 - 0xffff);
  for (let i = vista.byteLength - 22; i >= minimo; i--) {
    if (
      vista.getUint32(i, true) === FIRMA_EOCD &&
      i + 22 + vista.getUint16(i + 20, true) === vista.byteLength
    ) {
      return i;
    }
  }
  return -1;
}

function revisarExtras(vista: DataView, inicio: number, largo: number): void {
  const fin = inicio + largo;
  let p = inicio;
  while (p + 4 <= fin) {
    if (EXTRAS_PROHIBIDOS.has(vista.getUint16(p, true))) throw danado('campo extra no permitido');
    p += 4 + vista.getUint16(p + 2, true);
  }
  if (p !== fin) throw danado('campo extra');
}

/** Nombre ASCII visible y relativo, sin "\\" ni segmentos vacíos, "." o ".." (carpetas: "x/"). */
function nombreSeguro(bytes: Uint8Array): string {
  if (bytes.length === 0 || bytes.some((b) => b < 0x20 || b > 0x7e)) {
    throw danado('nombre de parte');
  }
  const nombre = String.fromCharCode(...bytes);
  const segmentos = nombre.replace(/\/$/, '').split('/');
  if (nombre.includes('\\') || segmentos.some((s) => s === '' || s === '.' || s === '..')) {
    throw danado('nombre de parte');
  }
  return nombre;
}

function descomprimir(datos: Uint8Array, metodo: number, tamano: number): Uint8Array {
  if (metodo === 0) return datos;
  try {
    // El tope corta la descompresión apenas pasa del tamaño declarado (bombas ZIP).
    const salida = inflateRawSync(datos, { maxOutputLength: Math.max(1, tamano) });
    return new Uint8Array(salida.buffer, salida.byteOffset, salida.byteLength);
  } catch {
    throw danado('contenido comprimido');
  }
}

function iguales(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** El nombre de una parte lo escribe quien arma el archivo: solo se repite si es corto y normal. */
const mostrarParte = (nombre: string) =>
  /^[\w./[\]-]{1,64}$/.test(nombre) ? nombre : 'con un nombre no válido';
