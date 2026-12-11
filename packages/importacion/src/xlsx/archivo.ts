/**
 * Revisión previa de un .xlsx ANTES de entregarlo a exceljs (docs/03 §2, "Archivos maliciosos"):
 * tamaño, firma ZIP, que sea un libro de Excel, sin macros y sin "bombas" de descompresión.
 * Solo lee el directorio central del ZIP: no descomprime nada.
 *
 * Límite conocido: los tamaños descomprimidos son los que declara el ZIP. Un archivo que mienta
 * se frena con el tope de 10 MB comprimidos, con que solo el admin autenticado sube archivos y
 * con el límite de memoria del contenedor del worker (fase 8).
 */

export interface LimitesXlsx {
  /** Tamaño máximo del archivo subido (docs/03: Excel ≤ 10 MB). */
  bytesMaximos: number;
  /** Suma máxima de los tamaños descomprimidos que declara el ZIP. */
  bytesDescomprimidosMaximos: number;
  /** Máximo de entradas del ZIP. */
  entradasMaximas: number;
}

export const LIMITES_XLSX: LimitesXlsx = {
  bytesMaximos: 10 * 1024 * 1024,
  bytesDescomprimidosMaximos: 100 * 1024 * 1024,
  entradasMaximas: 2_000,
};

export class ArchivoInvalidoError extends Error {
  override readonly name = 'ArchivoInvalidoError';
}

const FIRMA_EOCD = 0x06054b50;
const FIRMA_DIRECTORIO = 0x02014b50;
const FIRMA_ZIP64_LOCALIZADOR = 0x07064b50;

/** Lanza ArchivoInvalidoError si el archivo no es un .xlsx aceptable. */
export function validarArchivoXlsx(archivo: Uint8Array, limites: LimitesXlsx = LIMITES_XLSX): void {
  if (archivo.byteLength === 0) throw new ArchivoInvalidoError('El archivo está vacío.');
  if (archivo.byteLength > limites.bytesMaximos) {
    throw new ArchivoInvalidoError(
      `El archivo supera el máximo de ${Math.round(limites.bytesMaximos / 1024 / 1024)} MB.`,
    );
  }
  // Firma de un ZIP (todo .xlsx lo es): "PK\x03\x04".
  if (!(archivo[0] === 0x50 && archivo[1] === 0x4b && archivo[2] === 0x03 && archivo[3] === 0x04)) {
    throw new ArchivoInvalidoError('No es un archivo .xlsx (Excel 2007 o posterior).');
  }

  const vista = new DataView(archivo.buffer, archivo.byteOffset, archivo.byteLength);
  const eocd = buscarFinDelDirectorio(vista);
  if (eocd < 0) throw new ArchivoInvalidoError('El archivo .xlsx está dañado (ZIP incompleto).');
  if (eocd >= 20 && vista.getUint32(eocd - 20, true) === FIRMA_ZIP64_LOCALIZADOR) {
    throw new ArchivoInvalidoError('El archivo .xlsx usa ZIP64, que no se acepta.');
  }

  const entradas = vista.getUint16(eocd + 10, true);
  const inicio = vista.getUint32(eocd + 16, true);
  if (entradas > limites.entradasMaximas) {
    throw new ArchivoInvalidoError('El archivo .xlsx tiene demasiadas partes internas.');
  }

  const nombres = new Set<string>();
  let total = 0;
  let pos = inicio;
  const decodificador = new TextDecoder();
  for (let i = 0; i < entradas; i++) {
    if (pos + 46 > eocd || vista.getUint32(pos, true) !== FIRMA_DIRECTORIO) {
      throw new ArchivoInvalidoError('El archivo .xlsx está dañado (directorio ZIP inválido).');
    }
    const descomprimido = vista.getUint32(pos + 24, true);
    const largoNombre = vista.getUint16(pos + 28, true);
    const largoExtra = vista.getUint16(pos + 30, true);
    const largoComentario = vista.getUint16(pos + 32, true);
    const fin = pos + 46 + largoNombre;
    if (fin > eocd) throw new ArchivoInvalidoError('El archivo .xlsx está dañado.');
    nombres.add(decodificador.decode(archivo.subarray(pos + 46, fin)).toLowerCase());

    total += descomprimido;
    if (total > limites.bytesDescomprimidosMaximos) {
      throw new ArchivoInvalidoError(
        'El contenido del archivo es demasiado grande al descomprimirlo.',
      );
    }
    pos = fin + largoExtra + largoComentario;
  }

  if (!nombres.has('xl/workbook.xml') || !nombres.has('[content_types].xml')) {
    throw new ArchivoInvalidoError('El archivo no es un libro de Excel (.xlsx).');
  }
  if ([...nombres].some((n) => n.endsWith('vbaproject.bin') || n.includes('activex'))) {
    throw new ArchivoInvalidoError('El archivo tiene macros o controles ActiveX: no se acepta.');
  }
}

/** Posición del registro "End of Central Directory" (al final, antes de un comentario ≤ 64 KB). */
function buscarFinDelDirectorio(vista: DataView): number {
  const minimo = Math.max(0, vista.byteLength - 22 - 0xffff);
  for (let i = vista.byteLength - 22; i >= minimo; i--) {
    if (vista.getUint32(i, true) === FIRMA_EOCD) return i;
  }
  return -1;
}
