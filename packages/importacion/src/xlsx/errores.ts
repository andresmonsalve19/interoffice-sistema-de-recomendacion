/** El archivo no se puede importar; el mensaje es un texto fijo, sin datos del archivo. */
export class ArchivoInvalidoError extends Error {
  override readonly name = 'ArchivoInvalidoError';
}

export const danado = (detalle: string) =>
  new ArchivoInvalidoError(`El archivo .xlsx está dañado o no es válido (${detalle}).`);
