/**
 * Salida de los CLI de importación. Los mensajes pueden repetir textos del archivo (referencias,
 * códigos, el nombre de la hoja): un ESC escondido en ellos borraría líneas o escribiría en el
 * portapapeles de la terminal (OSC 52), y un U+202E invertiría lo que se ve. Por eso se cambia
 * todo carácter de control o de formato, y los separadores de línea y de párrafo (U+2028, U+2029),
 * por "�" antes de escribir (auditorías de la 2.5 y la 2.7).
 */
export function escribir(valor: unknown): void {
  console.error(String(valor).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '\uFFFD'));
}
