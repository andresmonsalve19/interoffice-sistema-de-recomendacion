/**
 * Los modelos o los prompts de los agentes como texto ordenado, para comparar configuraciones:
 * el optimizador (7.3) mide con una y la aprobación (7.4) exige que siga siendo la misma.
 */
export const firmaModelos = (
  filas: readonly { agente: string; proveedor: string; modelo: string }[],
) =>
  filas
    .map((f) => `${f.agente}:${f.proveedor}:${f.modelo}`)
    .sort()
    .join('|');

/** Sin la lista (corridas viejas, de antes de la 7.3), `null`: no se compara. */
export const firmaPrompts = (filas?: readonly { agente: string; promptVersionId: string }[]) =>
  filas === undefined
    ? null
    : filas
        .map((f) => `${f.agente}:${f.promptVersionId}`)
        .sort()
        .join('|');
