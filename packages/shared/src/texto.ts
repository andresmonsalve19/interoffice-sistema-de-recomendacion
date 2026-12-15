/**
 * Caracteres que no se ven en Excel ni en el panel, pero sí llegan a los embeddings y al
 * contexto de la IA: un texto escondido sería una vía de inyección de instrucciones (OWASP
 * LLM01, auditorías de la 3.4 y la 3.5). La misma regla vale para los lectores de Excel y para
 * el CRUD del admin.
 *
 * - `Cc` y `Cf`: control y formato (ancho cero, cambio de dirección, etiquetas U+E0000–E007F).
 * - `Co`, `Cn` y `Cs`: uso privado, sin asignar y sustitutos sueltos.
 * - `Default_Ignorable_Code_Point`: selectores de variación (U+FE00–FE0F, U+E0100–E01EF), el
 *   separador de grafemas U+034F y los rellenos Hangul (U+115F, U+1160, U+3164, U+FFA0).
 * - U+2800: el braille en blanco, que se ve como un espacio.
 *
 * `Cn` depende de la versión de Unicode de Node: un carácter que una versión nueva asigna deja de
 * rechazarse al actualizar Node. Por eso las imágenes fijan la versión de Node.
 */
const CLASE = String.raw`[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Default_Ignorable_Code_Point}\u{2800}]`;

const INVISIBLES = new RegExp(CLASE, 'u');
/** Igual, pero acepta el salto de línea y la tabulación (textos de varias líneas). */
const INVISIBLES_SALVO_SALTOS = new RegExp(String.raw`(?![\n\t])${CLASE}`, 'u');

/** ¿El texto tiene algún carácter invisible? Con `saltos`, acepta `\n` y `\t`. */
export function tieneInvisibles(texto: string, opciones: { saltos?: boolean } = {}): boolean {
  return (opciones.saltos ? INVISIBLES_SALVO_SALTOS : INVISIBLES).test(texto);
}

const INVISIBLES_GLOBAL_SALVO_SALTOS = new RegExp(String.raw`(?![\n\t])${CLASE}`, 'gu');

/**
 * El texto sin caracteres invisibles (deja `\n` y `\t`). Para lo que llega al contexto de la IA
 * desde la BD: el CRUD ya los rechaza, pero esto cubre una fila escrita por otro camino.
 */
export function quitarInvisibles(texto: string): string {
  return texto.replace(INVISIBLES_GLOBAL_SALVO_SALTOS, '');
}
