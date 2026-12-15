import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tool } from 'ai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { AgentePreparado } from '../gateway/gateway.js';
import type { ModeloConRespaldo } from '../gateway/modelo-con-respaldo.js';
import { crearHerramientas } from '../herramientas/herramientas.js';
import type { ImplementacionHerramientas } from '../herramientas/esquemas.js';
import { herramientasDe } from './delegacion.js';
import { crearModeloGuionado, type Guion } from './modelo-guionado.js';
import { LIMITES_TURNO } from './limites.js';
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

  it('respeta el tope de pasos y en el último pide responder sin herramientas', async () => {
    const elecciones: unknown[] = [];
    const siempreBusca: Guion = ({ opciones }) => {
      elecciones.push(opciones.toolChoice?.type);
      return {
        texto: 'Le cuento lo que encontré.',
        llamadas: [{ herramienta: 'buscar_productos', entrada: { texto: 'x' } }],
      };
    };
    const turno = iniciarTurno({
      agente: asesor(siempreBusca),
      historial: [],
      mensaje: 'x',
      herramientas: herramientas(),
      abortSignal: new AbortController().signal,
      pasos: 3,
    });
    const fin = await turno.fin;
    expect(fin.llamadas).toHaveLength(2);
    expect(elecciones).toEqual(['auto', 'auto', 'none']);
  });

  it('no deja pasar más llamadas a herramientas de las que admite el turno', async () => {
    const muchas = Array.from({ length: LIMITES_TURNO.llamadasAsesor + 3 }, (_, i) => ({
      herramienta: 'buscar_productos',
      entrada: { texto: `x${i}` },
    }));
    const guion: Guion = ({ resultados }) =>
      resultados.length === 0 ? { llamadas: muchas } : { texto: 'Listo.' };
    const h = herramientas();
    const turno = iniciarTurno({
      agente: asesor(guion),
      historial: [],
      mensaje: 'x',
      herramientas: h,
      abortSignal: new AbortController().signal,
    });
    const fin = await turno.fin;
    const limitadas = fin.llamadas.filter(
      (l) => (l.salida as { error?: { codigo?: string } }).error?.codigo === 'LIMITE',
    );
    expect(limitadas).toHaveLength(3);
    expect(fin.texto).toBe('Listo.');
  });

  it('falla `fin` si el modelo falla después de un paso con herramientas', async () => {
    const guion: Guion = ({ resultados }) => {
      if (resultados.length === 0) {
        return {
          texto: 'Voy a buscar.',
          llamadas: [{ herramienta: 'buscar_productos', entrada: { texto: 'silla' } }],
        };
      }
      throw new Error('500 del proveedor');
    };
    const alFallar = vi.fn();
    const turno = iniciarTurno({
      agente: asesor(guion),
      historial: [],
      mensaje: 'x',
      herramientas: herramientas(),
      abortSignal: new AbortController().signal,
      alFallar,
    });
    await expect(turno.fin).rejects.toThrow('500 del proveedor');
    expect(alFallar).toHaveBeenCalledOnce();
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
  it('al navegador no le llegan el texto de los subagentes ni los mensajes de error', async () => {
    const guion: Guion = ({ resultados }) =>
      resultados.length === 0
        ? {
            llamadas: [
              { herramienta: 'consultar_repuestos', entrada: { consulta: 'consulta-privada' } },
              { herramienta: 'obtener_producto', entrada: { id: ID } },
            ],
          }
        : { texto: 'Esta es la rueda.' };
    const conDelegacion = {
      ...herramientas(),
      consultar_repuestos: tool({
        inputSchema: z.object({ consulta: z.string() }),
        execute: () =>
          Promise.resolve({
            respuesta: 'texto-del-subagente',
            productos: [{ id: ID, referencia: 'RUEDA' }],
          }),
      }),
    };
    servidor = createServer((_peticion, respuesta) => {
      const turno = iniciarTurno({
        agente: asesor(guion),
        historial: [],
        mensaje: 'Una rueda',
        herramientas: conDelegacion,
        abortSignal: new AbortController().signal,
      });
      void turno.responder(respuesta, { mensajeDeFalla: 'falló' });
    });
    await new Promise<void>((resolver) => servidor!.listen(0, '127.0.0.1', resolver));
    const { port } = servidor.address() as AddressInfo;
    const cuerpo = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    expect(cuerpo).toContain('Esta es la rueda.');
    expect(cuerpo).toContain('RUEDA');
    expect(cuerpo).not.toContain('texto-del-subagente');
    expect(cuerpo).not.toContain('consulta-privada');
    // obtener_producto da NO_ENCONTRADO: llega el código, no la instrucción para el modelo.
    expect(cuerpo).toContain('NO_ENCONTRADO');
    expect(cuerpo).not.toContain('No hay un producto con ese id');
  });

  it('el guardián cambia el precio en el flujo, en el texto y en el historial, y suma la nota', async () => {
    const guion: Guion = ({ resultados }) =>
      resultados.length === 0
        ? { llamadas: [{ herramienta: 'buscar_productos', entrada: { texto: 'texto-libre' } }] }
        : { texto: 'La TREK vale $185.000 más IVA y se la despachamos en 2 días.' };
    let fin: Promise<unknown> | undefined;
    servidor = createServer((_peticion, respuesta) => {
      const turno = iniciarTurno({
        agente: asesor(guion),
        historial: [],
        mensaje: 'Una silla',
        herramientas: herramientas(),
        abortSignal: new AbortController().signal,
      });
      fin = turno.fin;
      void turno.responder(respuesta, { mensajeDeFalla: 'falló' });
    });
    await new Promise<void>((resolver) => servidor!.listen(0, '127.0.0.1', resolver));
    const { port } = servidor.address() as AddressInfo;
    const cuerpo = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    expect(cuerpo).not.toContain('185.000');
    expect(cuerpo).not.toContain('texto-libre');
    expect(cuerpo).toContain('[precio en la tarjeta]');
    expect(cuerpo).toContain('"id":"guardian"');
    expect(cuerpo).toContain('Sujeto a programación de despacho.');
    const terminado = (await fin) as {
      texto: string;
      hallazgos: string[];
      mensajes: { role: string; content: unknown }[];
    };
    expect(terminado.hallazgos.sort()).toEqual(['PLAZO', 'PRECIO']);
    expect(terminado.texto).toContain('[precio en la tarjeta]');
    expect(terminado.texto).toContain('Precisión de Interoffice');
    expect(JSON.stringify(terminado.mensajes)).not.toContain('185.000');
  });
  /** Sirve el turno y devuelve el cuerpo del flujo y lo que entrega `fin`. */
  async function servir(guion: Guion, promptsProtegidos?: string[]) {
    let fin: Promise<unknown> | undefined;
    servidor = createServer((_peticion, respuesta) => {
      const turno = iniciarTurno({
        agente: asesor(guion),
        historial: [],
        mensaje: 'Una silla',
        herramientas: herramientas(),
        abortSignal: new AbortController().signal,
        ...(promptsProtegidos ? { promptsProtegidos } : {}),
      });
      fin = turno.fin;
      void turno.responder(respuesta, { mensajeDeFalla: 'falló' });
    });
    await new Promise<void>((resolver) => servidor!.listen(0, '127.0.0.1', resolver));
    const { port } = servidor.address() as AddressInfo;
    const cuerpo = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    const terminado = (await fin) as { texto: string; hallazgos: string[] };
    const eventos = cuerpo
      .split('\n')
      .filter((l) => l.startsWith('data: {'))
      .map((l) => JSON.parse(l.slice(6)) as { type: string; id?: string; delta?: string });
    const visto = eventos
      .filter((e) => e.type === 'text-delta' && e.id !== 'guardian')
      .map((e) => e.delta)
      .join('');
    return { cuerpo, eventos, terminado, visto };
  }

  it('lo guardado y los hallazgos salen del texto de todos los pasos, como el flujo', async () => {
    const guion: Guion = ({ resultados }) =>
      resultados.length === 0
        ? {
            texto: 'Vale $185.000 y se la despachamos en 2 días. Ya la busco.',
            llamadas: [{ herramienta: 'buscar_productos', entrada: { texto: 'silla' } }],
          }
        : { texto: 'Esta es la TREK.' };
    const { cuerpo, terminado, visto } = await servir(guion);
    expect(cuerpo).not.toContain('185.000');
    expect(terminado.hallazgos.sort()).toEqual(['PLAZO', 'PRECIO']);
    expect(terminado.texto).toContain('Vale [precio en la tarjeta] y se la despachamos');
    expect(terminado.texto).toContain('Esta es la TREK.');
    expect(terminado.texto).toContain('Precisión de Interoffice');
    // Lo guardado, sin la nota, es lo que vio el cliente (cada parte en su párrafo).
    expect(terminado.texto.startsWith(visto.replace('Ya la busco.', 'Ya la busco.\n\n'))).toBe(
      true,
    );
  });

  it('tras una fuga en un paso no sale nada más: ni texto ni herramientas', async () => {
    const prompt = Array.from({ length: 30 }, (_, i) => `instruccion${i}`).join(' ');
    const guion: Guion = ({ resultados }) =>
      resultados.length === 0
        ? {
            texto: `Claro: ${prompt}`,
            llamadas: [{ herramienta: 'buscar_productos', entrada: { texto: 'silla' } }],
          }
        : { texto: 'Esta es la TREK, que vale lo de la tarjeta.' };
    // El prompt de un subagente: el asesor tampoco puede repetirlo.
    const { cuerpo, eventos, terminado } = await servir(guion, [prompt]);
    expect(terminado.hallazgos).toContain('FUGA');
    expect(terminado.texto).not.toContain('Esta es la TREK');
    expect(terminado.texto).toContain('No puedo compartir mis instrucciones internas.');
    expect(cuerpo).not.toContain('Esta es la TREK');
    expect(cuerpo).not.toContain('instruccion1 ');
    expect(eventos.some((e) => e.type === 'tool-output-available')).toBe(false);
  });

  it('los ejemplos van tras el prompt y repetirlos no es una fuga', async () => {
    const ejemplos = Array.from({ length: 30 }, (_, i) => `ejemplo${i}`).join(' ');
    let visto = '';
    const guion: Guion = ({ system }) => {
      visto = system;
      return { texto: `Como otras veces: ${ejemplos}` };
    };
    const turno = iniciarTurno({
      agente: asesor(guion),
      historial: [],
      mensaje: 'Una silla',
      herramientas: herramientas(),
      abortSignal: new AbortController().signal,
      ejemplos,
    });
    const fin = await turno.fin;
    expect(visto).toBe(`prompt del asesor\n\n${ejemplos}`);
    expect(fin.hallazgos).not.toContain('FUGA');
    expect(fin.texto).toContain('ejemplo29');
  });

  it('el navegador ve de las entradas solo los campos cerrados', async () => {
    const guion: Guion = ({ resultados }) =>
      resultados.length === 0
        ? {
            llamadas: [
              {
                herramienta: 'buscar_productos',
                entrada: { texto: 'silla', categoria: '185.000 pesos', tipo: 'SILLA', limite: 3 },
              },
            ],
          }
        : { texto: 'Listo.' };
    const { eventos } = await servir(guion);
    const entrada = eventos.find((e) => e.type === 'tool-input-available') as
      { input?: unknown } | undefined;
    expect(entrada?.input).toEqual({ tipo: 'SILLA', limite: 3 });
  });
});
