/**
 * Las secciones de la política: cada línea que empieza por `## ` es un título y lo que sigue, su
 * cuerpo (párrafos, viñetas y negrita, que pinta `TextoAsesor`). Lo de antes del primer título va
 * sin título.
 */
export function seccionesDe(texto: string): { titulo: string | null; cuerpo: string }[] {
  return texto
    .split(/^(?=##\s)/m)
    .map((parte) => {
      const titulo = /^##\s+(.*)(?:\n|$)/.exec(parte);
      return titulo
        ? { titulo: titulo[1]!.trim() || null, cuerpo: parte.slice(titulo[0].length).trim() }
        : { titulo: null, cuerpo: parte.trim() };
    })
    .filter(({ titulo, cuerpo }) => titulo !== null || cuerpo !== '');
}
