/**
 * Lector CSV mínimo (RFC 4180): separador coma, comillas dobles, comillas escapadas ("") y
 * saltos de línea dentro de comillas. Solo para los archivos de context/data (UTF-8, generados
 * por nosotros); los archivos que suben los usuarios son Excel y tienen su propio importador.
 */
export function leerCsv(texto: string): Record<string, string>[] {
  const filas = separarFilas(texto.replace(/^\uFEFF/, ''));
  const encabezado = filas.shift();
  if (!encabezado) return [];

  return filas.map((celdas, i) => {
    if (celdas.length !== encabezado.length) {
      throw new Error(
        `CSV: la fila ${i + 2} tiene ${celdas.length} columnas y el encabezado ${encabezado.length}.`,
      );
    }
    return Object.fromEntries(encabezado.map((columna, j) => [columna, celdas[j] ?? '']));
  });
}

function separarFilas(texto: string): string[][] {
  const filas: string[][] = [];
  let fila: string[] = [];
  let celda = '';
  let entreComillas = false;

  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (entreComillas) {
      if (c === '"' && texto[i + 1] === '"') {
        celda += '"';
        i++;
      } else if (c === '"') {
        entreComillas = false;
      } else {
        celda += c;
      }
    } else if (c === '"') {
      entreComillas = true;
    } else if (c === ',') {
      fila.push(celda);
      celda = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      fila.push(celda);
      filas.push(fila);
      fila = [];
      celda = '';
    } else {
      celda += c;
    }
  }
  if (entreComillas) throw new Error('CSV: comillas sin cerrar.');
  if (celda !== '' || fila.length > 0) {
    fila.push(celda);
    filas.push(fila);
  }
  return filas;
}
