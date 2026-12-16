import { describe, expect, it } from 'vitest';
import { idsDeRespuesta } from './historial.service.js';

const A = '0190a1b2-0000-7000-8000-00000000000a';
const B = '0190a1b2-0000-7000-8000-00000000000b';

/** Un turno guardado como lo deja el chat: los mensajes del modelo con sus herramientas. */
const guardado = (contenido: unknown[]) => ({
  mensajes: [{ role: 'assistant', content: contenido }],
});
const busqueda = (id: string, salida: unknown) => [
  { type: 'tool-call', toolCallId: id, toolName: 'buscar_productos', input: { texto: 'silla' } },
  { type: 'tool-result', toolCallId: id, toolName: 'buscar_productos', output: salida },
];

describe('idsDeRespuesta (B93)', () => {
  it('sin precio_para_cliente, toma lo buscado que el texto nombra', () => {
    const toolCalls = guardado(
      busqueda('1', {
        type: 'json',
        value: {
          productos: [
            { id: A, referencia: 'TREK' },
            { id: B, referencia: 'EVO' },
          ],
        },
      }),
    );
    expect(idsDeRespuesta(toolCalls, 'Le sirve la EVO.')).toEqual([B]);
  });

  it('una búsqueda con error o una forma rara no aporta ids', () => {
    const conError = guardado(busqueda('1', { type: 'error-text', value: 'falló' }));
    expect(idsDeRespuesta(conError, 'TREK')).toEqual([]);
    expect(idsDeRespuesta({ mensajes: 'nada' }, 'TREK')).toEqual([]);
    expect(idsDeRespuesta(null, 'TREK')).toEqual([]);
  });
});
