import { describe, expect, it } from 'vitest';
import {
  actividad,
  aplicarTrozo,
  idsRecomendados,
  leerEventos,
  RESPUESTA_VACIA,
  type Respuesta,
  SilencioDelFlujo,
  textos,
} from './flujo';

const ID_A = '0190a3b2-1111-7000-8000-000000000001';
const ID_B = '0190a3b2-2222-7000-8000-000000000002';

const aplicar = (trozos: unknown[], desde: Respuesta = RESPUESTA_VACIA) =>
  trozos.reduce<Respuesta>((r, t) => aplicarTrozo(r, t), desde);

function cuerpoDe(partes: string[]): ReadableStream<Uint8Array> {
  const codificador = new TextEncoder();
  return new ReadableStream({
    start(control) {
      for (const parte of partes) control.enqueue(codificador.encode(parte));
      control.close();
    },
  });
}

async function todos(cuerpo: ReadableStream<Uint8Array>, esperaMs = 1_000) {
  const eventos: unknown[] = [];
  for await (const evento of leerEventos(cuerpo, esperaMs)) eventos.push(evento);
  return eventos;
}

describe('aplicarTrozo', () => {
  it('arma el texto por deltas y toma la conversación y el id de la respuesta del inicio', () => {
    const r = aplicar([
      { type: 'start', messageMetadata: { conversacionId: 'c-1', mensajeId: 'm-1' } },
      { type: 'start-step' },
      { type: 'text-start', id: 't1' },
      { type: 'text-delta', id: 't1', delta: 'Hola, ' },
      { type: 'text-delta', id: 't1', delta: 'le ayudo.' },
      { type: 'text-end', id: 't1' },
      { type: 'finish-step' },
      { type: 'finish' },
    ]);
    expect(r.conversacionId).toBe('c-1');
    expect(r.mensajeId).toBe('m-1');
    expect(r.fin).toBe('terminada');
    expect(textos(r.partes).map((p) => p.texto)).toEqual(['Hola, le ayudo.']);
  });

  it('sigue las herramientas por su llamada y marca la nota del guardián', () => {
    const r = aplicar([
      { type: 'tool-input-start', toolCallId: 'x', toolName: 'buscar_productos' },
      { type: 'tool-input-available', toolCallId: 'x', toolName: 'buscar_productos', input: {} },
      { type: 'tool-output-available', toolCallId: 'x', output: { productos: [] } },
      { type: 'tool-input-available', toolCallId: 'y', toolName: 'politicas', input: {} },
      { type: 'tool-output-error', toolCallId: 'y', errorText: 'La herramienta no respondió.' },
      { type: 'text-start', id: 'guardian' },
      { type: 'text-delta', id: 'guardian', delta: 'Nota' },
    ]);
    expect(r.partes.map((p) => (p.tipo === 'herramienta' ? p.estado : p.guardian))).toEqual([
      'lista',
      'error',
      true,
    ]);
  });

  it('reset-step quita lo agregado en el paso en curso', () => {
    const r = aplicar([
      { type: 'start-step' },
      { type: 'text-start', id: 'a' },
      { type: 'text-delta', id: 'a', delta: 'Primero' },
      { type: 'text-end', id: 'a' },
      { type: 'finish-step' },
      { type: 'start-step' },
      { type: 'text-start', id: 'a' },
      { type: 'text-delta', id: 'a', delta: 'Se retira' },
      { type: 'reset-step' },
    ]);
    expect(textos(r.partes).map((p) => p.texto)).toEqual(['Primero']);
  });

  it('un id de texto repetido en otro paso escribe en la parte nueva', () => {
    const r = aplicar([
      { type: 'text-start', id: 'a' },
      { type: 'text-delta', id: 'a', delta: 'uno' },
      { type: 'text-end', id: 'a' },
      { type: 'text-start', id: 'a' },
      { type: 'text-delta', id: 'a', delta: 'dos' },
    ]);
    expect(textos(r.partes).map((p) => p.texto)).toEqual(['uno', 'dos']);
  });

  it('el error y la detención cierran la respuesta; lo desconocido se ignora', () => {
    expect(aplicar([{ type: 'error', errorText: 'Falla' }])).toMatchObject({
      fin: 'error',
      error: 'Falla',
    });
    expect(aplicar([{ type: 'abort' }]).fin).toBe('detenida');
    const r = aplicar([
      null,
      'x',
      { type: 'reasoning-delta', delta: 'secreto' },
      { type: 'source-url' },
    ]);
    expect(r).toEqual(RESPUESTA_VACIA);
  });
});

describe('idsRecomendados', () => {
  it('toma los ids de precio_para_cliente, en orden, sin repetir ni basura', () => {
    const r = aplicar([
      { type: 'tool-input-available', toolCallId: '1', toolName: 'buscar_productos', input: {} },
      {
        type: 'tool-input-available',
        toolCallId: '2',
        toolName: 'precio_para_cliente',
        input: { ids: [ID_B, ID_A.toUpperCase(), 'no-es-id', '-'.repeat(36), 7] },
      },
      {
        type: 'tool-input-available',
        toolCallId: '3',
        toolName: 'precio_para_cliente',
        input: { ids: [ID_A] },
      },
    ]);
    expect(idsRecomendados(r.partes)).toEqual([ID_B, ID_A]);
  });

  it('no cuenta una llamada con error', () => {
    const r = aplicar([
      {
        type: 'tool-input-available',
        toolCallId: '2',
        toolName: 'precio_para_cliente',
        input: { ids: [ID_A] },
      },
      { type: 'tool-input-error', toolCallId: '2' },
    ]);
    expect(idsRecomendados(r.partes)).toEqual([]);
  });

  it('sin precio_para_cliente, muestra lo buscado que el texto nombra (B93)', () => {
    const r = aplicar([
      { type: 'tool-input-available', toolCallId: '1', toolName: 'buscar_productos', input: {} },
      {
        type: 'tool-output-available',
        toolCallId: '1',
        output: {
          productos: [
            { id: ID_A, referencia: 'TREK' },
            { id: ID_B, referencia: 'DC-680' },
          ],
        },
      },
      { type: 'text-start', id: 't' },
      { type: 'text-delta', id: 't', delta: 'Le recomiendo la DC-680 por su espaldar alto.' },
      { type: 'text-end', id: 't' },
    ]);
    expect(idsRecomendados(r.partes)).toEqual([ID_B]);
  });
});

describe('actividad', () => {
  it('dice qué consulta el asesor y calla cuando escribe o terminó', () => {
    expect(actividad(RESPUESTA_VACIA)).toBe('Pensando…');
    const buscando = aplicar([
      { type: 'tool-input-start', toolCallId: 'x', toolName: 'buscar_productos' },
    ]);
    expect(actividad(buscando)).toBe('Buscando en el catálogo…');
    const escribiendo = aplicar([{ type: 'text-start', id: 't' }], buscando);
    expect(actividad(escribiendo)).toBeNull();
    expect(actividad(aplicar([{ type: 'finish' }], buscando))).toBeNull();
  });
});

describe('leerEventos', () => {
  it('une eventos partidos, salta latidos y para en [DONE]', async () => {
    const eventos = await todos(
      cuerpoDe([
        ': latido\n\n',
        'data: {"type":"st',
        'art"}\r\n\r\ndata: no-json\n\n',
        'data: {"type":"finish"}\n\n',
        'data: [DONE]\n\n',
        'data: {"type":"despues"}\n\n',
      ]),
    );
    expect(eventos).toEqual([{ type: 'start' }, { type: 'finish' }]);
  });

  it('no pierde el último evento si el flujo cierra sin línea vacía', async () => {
    const eventos = await todos(
      cuerpoDe(['data: {"type":"start"}\n\n', 'data: {"type":"finish"}']),
    );
    expect(eventos).toEqual([{ type: 'start' }, { type: 'finish' }]);
  });

  it('corta si el flujo se calla', async () => {
    const callado = new ReadableStream<Uint8Array>({ start() {} });
    await expect(todos(callado, 20)).rejects.toBeInstanceOf(SilencioDelFlujo);
  });
});
