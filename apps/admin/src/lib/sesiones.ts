/**
 * Nombre corto del navegador y del sistema de una sesión, a partir de su User-Agent, para que la
 * persona reconozca sus equipos en «Mi cuenta». Es solo una ayuda: el User-Agent lo escribe el
 * navegador y puede mentir, por eso la lista muestra también la IP y las horas.
 */
export function describirNavegador(userAgent: string): string {
  const navegador = /Edg\//.test(userAgent)
    ? 'Edge'
    : /OPR\//.test(userAgent)
      ? 'Opera'
      : /Firefox\//.test(userAgent)
        ? 'Firefox'
        : /Chrome\//.test(userAgent)
          ? 'Chrome'
          : /Safari\//.test(userAgent)
            ? 'Safari'
            : null;
  const sistema = /Android/.test(userAgent)
    ? 'Android'
    : /iPhone|iPad/.test(userAgent)
      ? 'iOS'
      : /Windows/.test(userAgent)
        ? 'Windows'
        : /Mac OS X|Macintosh/.test(userAgent)
          ? 'macOS'
          : /Linux/.test(userAgent)
            ? 'Linux'
            : null;
  if (navegador && sistema) return `${navegador} en ${sistema}`;
  return navegador ?? sistema ?? 'Navegador desconocido';
}
