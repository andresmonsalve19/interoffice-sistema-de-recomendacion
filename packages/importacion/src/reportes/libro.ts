import ExcelJS from 'exceljs';

/** Una celda del reporte: texto, número o vacía. */
export type CeldaReporte = string | number | null;

/** Una hoja del reporte: su nombre, sus columnas y sus filas. */
export interface HojaReporte {
  /** Nombre de la pestaña: Excel acepta hasta 31 caracteres y sin `\ / ? * [ ] :`. */
  nombre: string;
  columnas: { titulo: string; ancho?: number; formato?: string }[];
  filas: CeldaReporte[][];
}

/**
 * Un texto que Excel tomaría como fórmula (`= + - @`, o un tabulador o retorno al inicio) se
 * guarda con un apóstrofo delante: un texto que escribió un cliente (una búsqueda, un nombre) no
 * se ejecuta al abrir el archivo (OWASP, inyección de CSV).
 */
export function textoSeguro(valor: string): string {
  return /^[=+\-@\t\r]/.test(valor) ? `'${valor}` : valor;
}

function nombreDeHoja(nombre: string): string {
  return nombre.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Hoja';
}

/** Arma un .xlsx con una hoja por tabla, con el encabezado fijo (tablero del Inicio, ADR-044). */
export async function crearLibroReporte(
  hojas: readonly HojaReporte[],
  titulo = 'Reporte',
): Promise<Uint8Array> {
  const libro = new ExcelJS.Workbook();
  libro.creator = 'Comercializadora Interoffice';
  libro.title = titulo;
  for (const datos of hojas) {
    const hoja = libro.addWorksheet(nombreDeHoja(datos.nombre), {
      views: [{ state: 'frozen', ySplit: 1 }],
    });
    hoja.columns = datos.columnas.map((c) => ({
      header: c.titulo,
      width: c.ancho ?? 18,
      ...(c.formato ? { style: { numFmt: c.formato } } : {}),
    }));
    const encabezado = hoja.getRow(1);
    encabezado.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    encabezado.eachCell((celda) => {
      celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2D318C' } };
    });
    for (const fila of datos.filas) {
      hoja.addRow(fila.map((v) => (typeof v === 'string' ? textoSeguro(v) : v)));
    }
  }
  return new Uint8Array(await libro.xlsx.writeBuffer());
}
