/**
 * El archivo no se puede importar. El mensaje es un texto fijo; a lo sumo nombra una parte del ZIP
 * o una celda, y solo si es corta y normal (`mostrarParte`, `conFormula`), nunca su contenido.
 */
export class ArchivoInvalidoError extends Error {
  override readonly name = 'ArchivoInvalidoError';
}

export const danado = (detalle: string, opciones?: ErrorOptions) =>
  new ArchivoInvalidoError(`El archivo .xlsx está dañado o no es válido (${detalle}).`, opciones);
