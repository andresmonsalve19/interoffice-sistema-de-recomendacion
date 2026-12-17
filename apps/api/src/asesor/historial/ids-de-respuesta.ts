import { idsParaTarjetas, type LlamadaVista } from '@interoffice/shared';

type Objeto = Record<string, unknown>;
export const esObjeto = (valor: unknown): valor is Objeto =>
  typeof valor === 'object' && valor !== null;

/**
 * Los productos que el asesor mostró en una respuesta guardada, con la misma regla que la web
 * usa en vivo (`idsParaTarjetas`): los ids de `precio_para_cliente` o, si no lo llamó, lo que
 * trajeron sus búsquedas y el texto nombra. Lo guardado se lee con cuidado: cualquier forma rara
 * no aporta ids.
 */
export function idsDeRespuesta(toolCalls: unknown, texto: string): string[] {
  if (!esObjeto(toolCalls) || !Array.isArray(toolCalls['mensajes'])) return [];
  const partes = toolCalls['mensajes'].flatMap((m: unknown) =>
    esObjeto(m) && Array.isArray(m['content']) ? (m['content'] as unknown[]) : [],
  );
  const resultados = new Map<string, { salida: unknown; fallida: boolean }>();
  for (const parte of partes) {
    if (!esObjeto(parte) || parte['type'] !== 'tool-result') continue;
    if (typeof parte['toolCallId'] !== 'string') continue;
    const salida = parte['output'];
    const tipo = esObjeto(salida) ? salida['type'] : null;
    resultados.set(parte['toolCallId'], {
      salida: esObjeto(salida) && tipo === 'json' ? salida['value'] : undefined,
      fallida: typeof tipo === 'string' && tipo.startsWith('error'),
    });
  }
  const llamadas: LlamadaVista[] = [];
  for (const parte of partes) {
    if (!esObjeto(parte) || parte['type'] !== 'tool-call') continue;
    if (typeof parte['toolName'] !== 'string') continue;
    const id = parte['toolCallId'];
    const resultado = typeof id === 'string' ? resultados.get(id) : undefined;
    llamadas.push({
      herramienta: parte['toolName'],
      entrada: parte['input'],
      salida: resultado?.salida,
      fallida: resultado?.fallida ?? false,
    });
  }
  return idsParaTarjetas(llamadas, texto);
}
