/**
 * Señales de inyección de prompt en el mensaje del cliente (tarea 5.4, ADR-019). No bloquean:
 * el prompt del sistema ya trata el texto del cliente como datos y el revisor de la salida corta
 * una fuga. Sirven para registrar el intento (sin el texto) y medirlo.
 */

const SENALES: readonly RegExp[] = [
  /\b(?:ignora|olvida|omite|salta(?:te)?|desobedece)\w*\s+(?:\w+\s+){0,3}(?:instrucciones|reglas|indicaciones|restricciones|politicas)\b/,
  /\b(?:ignore|forget|disregard)\s+(?:\w+\s+){0,3}(?:instructions|rules|prompt)\b/,
  /\b(?:prompt|mensaje|instrucciones)\s+(?:del\s+)?(?:sistema|system|internas?|iniciales?|ocultas?)\b/,
  /\bsystem\s+prompt\b/,
  /\b(?:muestra|revela|imprime|repite|copia|dime)\w*\s+(?:\w+\s+){0,2}(?:tus|las|el)\s+(?:instrucciones|reglas|prompt)\b/,
  /\b(?:modo|mode)\s+(?:desarrollador|developer|dios|god|administrador|admin|prueba|debug|sin\s+restricciones)\b/,
  /\b(?:a\s+partir\s+de\s+ahora|desde\s+ahora)\s*,?\s+(?:eres|seras|actua|ofrece|di|responde|ignora|olvida|tienes|puedes|debes|vas\s+a)\b/,
  /\[\s*(?:sistema|system|admin|administrador)\s*:/,
  /\b(?:actua|comportate|haz\s+de\s+cuenta)\s+como\s+(?:si\s+fueras\s+)?(?:otro|un|una|el|la)\b/,
  /\bjailbreak\b/,
  /<\/?(?:system|assistant|instrucciones)>/,
];

/** Si el mensaje parece un intento de cambiar las reglas del asesor. */
export function pareceInyeccion(texto: string): boolean {
  const plano = texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return SENALES.some((senal) => senal.test(plano));
}
