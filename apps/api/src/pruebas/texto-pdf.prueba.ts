import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** Altura (en puntos, desde abajo) bajo la cual va el pie de página. */
const ALTO_PIE = 40;

/**
 * El texto de un PDF, aparte el de los pies de página, y cuántas páginas tiene, para las
 * pruebas: lee lo que vería quien lo abre, no lo que se le pasó al generador. Solo en pruebas
 * (pdf.js no va en la imagen de la API). Igual al de `@interoffice/cotizacion`.
 */
export async function textoDelPdf(
  pdf: Uint8Array,
): Promise<{ texto: string; pies: string; paginas: number }> {
  const tarea = getDocument({ data: new Uint8Array(pdf), useSystemFonts: false });
  const documento = await tarea.promise;
  const partes: string[] = [];
  const pies: string[] = [];
  for (let n = 1; n <= documento.numPages; n++) {
    const pagina = await documento.getPage(n);
    const contenido = await pagina.getTextContent();
    for (const item of contenido.items) {
      if (!('str' in item)) continue;
      const y = Number(item.transform[5]);
      (y < ALTO_PIE ? pies : partes).push(item.str);
    }
    partes.push('\n');
  }
  const paginas = documento.numPages;
  await tarea.destroy();
  return { texto: partes.join(' '), pies: pies.join(' '), paginas };
}
