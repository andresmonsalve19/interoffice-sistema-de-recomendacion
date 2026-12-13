import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentePreparado } from '../gateway/gateway.js';
import type { ModeloConRespaldo } from '../gateway/modelo-con-respaldo.js';
import { crearHerramientas } from '../herramientas/herramientas.js';
import type { ImplementacionHerramientas } from '../herramientas/esquemas.js';
import { herramientasDe } from './delegacion.js';
import { crearModeloGuionado, type Guion } from './modelo-guionado.js';
import { iniciarTurno } from './turno.js';

const ID = '00000000-0000-7000-8000-000000000001';

function asesor(guion: Guion): AgentePreparado {
  return {
    agente: 'ASESOR',
    modelo: crearModeloGuionado(guion) as unknown as ModeloConRespaldo,
    system: 'prompt del asesor',
    promptVersionId: 'p-1',
    principal: { proveedor: 'OPENAI', modelo: 'm' },
    respaldo: null,
    ajustes: {
      temperature: 0,
      maxOutputTokens: 100,
      maxRetries: 0,
      telemetry: { isEnabled: false },
      experimental_download: () => Promise.resolve([]),
    },
  };
}

function herramientas() {
  const impl: ImplementacionHerramientas = {
    buscarProductos: vi.fn().mockResolvedValue({
      productos: [{ id: ID, referencia: 'TREK', nombre: 'Silla' }],
      semantica: false,
    }),
    obtenerProducto: vi.fn().mockResolvedValue(null),
    precioParaCliente: vi.fn().mockResolvedValue([]),
    disponibilidad: vi.fn().mockResolvedValue([]),
    compatibilidadPartes: vi.fn().mockResolvedValue({ partes: [] }),
    agregarACotizacion: vi.fn(),
  };
  return herramientasDe('ASESOR', crearHerramientas(impl));
}

/** Busca una vez y luego responde con lo que encontró. */
const guionBusca: Guion = ({ resultados }) =>
  resultados.length === 0
    ? { llamadas: [{ herramienta: 'buscar_productos', entrada: { texto: 'silla' } }] }
    : { texto: 'Le recomiendo la TREK.' };

let servidor: Server | undefined;
afterEach(() => {
  servidor?.close();
  servidor = undefined;
});

describe('iniciarTurno', () => {
  it('termina sin que nadie lea el flujo y entrega texto, llamadas, mensajes y tokens', async () => {
    const turno = iniciarTurno({
      agente: asesor(guionBusca),
      historial: [{ role: 'assistant', content: 'Hola, ¿qué busca?' }],
      mensaje: 'Una silla',
      herramientas: herramientas(),
      abortSignal: new AbortController().signal,
    });
    const fin = await turno.fin;
    expect(fin.texto).toBe('Le recomiendo la TREK.');
    expect(fin.llamadas).toEqual([
      {
        herramienta: 'buscar_productos',
        entrada: { texto: 'silla' },
        salida: { productos: [{ id: ID, referencia: 'TREK', nombre: 'Silla' }], semantica: false },
      },
    ]);
    expect(fin.mensajes.map((m) => m.role)).toEqual(['assistant', 'tool', 'assistant']);
    expect(fin.tokensEntrada).toBe(20);
    expect(fin.tokensSalida).toBe(10);
  });

  it('respeta el tope de pasos', async () => {
    const siempreBusca: Guion = () => ({
      llamadas: [{ herramienta: 'buscar_productos', entrada: { texto: 'x' } }],
    });
    const turno = iniciarTurno({
      agente: asesor(siempreBusca),
      historial: [],
      mensaje: 'x',
      herramientas: herramientas(),
      abortSignal: new AbortController().signal,
      pasos: 3,
    });
    expect((await turno.fin).llamadas).toHaveLength(3);
  });

  it('falla `fin` si se cancela', async () => {
    const control = new AbortController();
    control.abort();
    const turno = iniciarTurno({
      agente: asesor(guionBusca),
      historial: [],
      mensaje: 'x',
      herramientas: herramientas(),
      abortSignal: control.signal,
    });
    await expect(turno.fin).rejects.toBeDefined();
  });

  it('escribe el flujo de UI con la metadata inicial y sin perder las cabeceras puestas', async () => {
    servidor = createServer((_peticion, respuesta) => {
      respuesta.setHeader('x-content-type-options', 'nosniff');
      const turno = iniciarTurno({
        agente: asesor(guionBusca),
        historial: [],
        mensaje: 'Una silla',
        herramientas: herramientas(),
        abortSignal: new AbortController().signal,
      });
      void turno.responder(respuesta, {
        metadataInicial: { conversacionId: 'c-1' },
        mensajeDeFalla: 'falló',
      });
    });
    await new Promise<void>((resolver) => servidor!.listen(0, '127.0.0.1', resolver));
    const { port } = servidor.address() as AddressInfo;
    const respuesta = await fetch(`http://127.0.0.1:${port}/`);
    const cuerpo = await respuesta.text();
    expect(respuesta.headers.get('content-type')).toContain('text/event-stream');
    expect(respuesta.headers.get('cache-control')).toBe('no-store, no-transform');
    expect(respuesta.headers.get('x-content-type-options')).toBe('nosniff');
    const eventos = cuerpo
      .split('\n')
      .filter((l) => l.startsWith('data: {'))
      .map((l) => JSON.parse(l.slice(6)) as { type: string; messageMetadata?: unknown });
    expect(eventos[0]).toMatchObject({ type: 'start', messageMetadata: { conversacionId: 'c-1' } });
    expect(eventos.map((e) => e.type)).toContain('tool-output-available');
    expect(cuerpo).toContain('Le recomiendo la TREK.');
    expect(cuerpo).not.toContain('falló');
  });
});
