/**
 * Salida de los CLI de importación. Los mensajes pueden repetir textos del archivo (referencias,
 * códigos, el nombre de la hoja): un ESC escondido en ellos borraría líneas o escribiría en el
 * portapapeles de la terminal (OSC 52), y un U+202E invertiría lo que se ve. Por eso se cambia
 * todo carácter de control o de formato por "�" antes de escribir (auditoría de la 2.5).
 */
export function escribir(valor: unknown): void {
  console.error(String(valor).replace(/[\p{Cc}\p{Cf}]/gu, '\uFFFD'));
}
