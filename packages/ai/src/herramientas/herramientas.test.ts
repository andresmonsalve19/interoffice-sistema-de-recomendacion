import type { LanguageModelV4CallOptions } from '@ai-sdk/provider';
import { asSchema, convertToModelMessages, generateText, isStepCount, type ToolSet } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it, vi } from 'vitest';
import type { ImplementacionHerramientas } from './esquemas.js';
import {
  crearHerramientas,
  ErrorDeHerramienta,
  NOMBRES_HERRAMIENTAS,
  type OpcionesHerramientas,
} from './herramientas.js';

const USO = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};

const ID_A = '00000000-0000-7000-8000-00000000000a';
const ID_B = '00000000-0000-7000-8000-00000000000b';
const PRECIO_SECRETO = 987_654;

function impl(cambios: Partial<ImplementacionHerramientas> = {}): ImplementacionHerramientas {
  return {
    buscarProductos: vi.fn().mockResolvedValue({ productos: [], semantica: true }),
    obtenerProducto: vi.fn().mockResolvedValue(null),
    precioParaCliente: vi.fn().mockResolvedValue([
      { id: ID_A, tipo: 'producto', precioSinIva: PRECIO_SECRETO },
      { id: ID_B, tipo: 'paquete', precioSinIva: null },
    ]),
    disponibilidad: vi.fn().mockResolvedValue([]),
    compatibilidadPartes: vi.fn().mockResolvedValue({ partes: [] }),
    agregarACotizacion: vi.fn().mockResolvedValue({ ok: true, lineas: [] }),
    ...cambios,
  };
}

/**
 * Corre un turno: el modelo llama la herramienta con `entrada` y luego responde. Devuelve el
 * resultado, el prompt que recibió el modelo en el segundo paso (lo que vio de la herramienta)
 * y las herramientas que se le ofrecieron.
 */
async function turno(
  herramienta: string,
  entrada: unknown,
  implementacion: ImplementacionHerramientas,
  opciones: OpcionesHerramientas = {},
) {
  const llamadas: LanguageModelV4CallOptions[] = [];
  const modelo = new MockLanguageModelV4({
    doGenerate: (llamada) => {
      llamadas.push(llamada);
      if (llamadas.length === 1) {
        return Promise.resolve({
          content: [
            {
              type: 'tool-call' as const,
              toolCallId: 'llamada-1',
              toolName: herramienta,
              input: JSON.stringify(entrada),
            },
          ],
          finishReason: { unified: 'tool-calls' as const, raw: undefined },
          usage: USO,
          warnings: [],
        });
      }
      return Promise.resolve({
        content: [{ type: 'text' as const, text: 'listo' }],
        finishReason: { unified: 'stop' as const, raw: undefined },
        usage: USO,
        warnings: [],
      });
    },
  });
  const resultado = await generateText({
    model: modelo,
    prompt: 'hola',
    tools: crearHerramientas(implementacion, opciones),
    stopWhen: isStepCount(2),
  });
  const vioElModelo = JSON.stringify(llamadas[1]?.prompt ?? []);
  return { resultado, vioElModelo, ofrecidas: llamadas[0]?.tools ?? [] };
}

/** Lo que devolvió la herramienta en el primer paso. */
function salida(resultado: Awaited<ReturnType<typeof turno>>['resultado']): unknown {
  const paso = resultado.steps[0];
  const resultadoHerramienta = paso?.toolResults[0];
  if (resultadoHerramienta) return resultadoHerramienta.output;
  return paso?.content.find((p) => p.type === 'tool-error');
}

describe('herramientas del asesor', () => {
  it('ofrece las siete herramientas de docs/04 §4', async () => {
    const { ofrecidas } = await turno('politicas', { tema: 'GARANTIA' }, impl());
    expect(ofrecidas.map((h) => h.name).sort()).toEqual([...NOMBRES_HERRAMIENTAS].sort());
  });

  it('ninguna herramienta acepta la lista, el cliente o la sesión como parámetro', async () => {
    const herramientas: ToolSet = crearHerramientas(impl());
    for (const nombre of NOMBRES_HERRAMIENTAS) {
      const esquema = await asSchema(herramientas[nombre]?.inputSchema).jsonSchema;
      const parametros = Object.keys(esquema.properties ?? {});
      expect(parametros.length, nombre).toBeGreaterThan(0);
      for (const parametro of parametros) {
        expect(parametro, nombre).not.toMatch(/lista|price|client|sesion|session|nit|cedula/i);
      }
      expect(esquema, nombre).toMatchObject({ additionalProperties: false });
    }
  });

  it.each([
    ['precio_para_cliente', { ids: [ID_A], priceListId: ID_B }],
    ['precio_para_cliente', { ids: [ID_A], lista: 2 }],
    ['agregar_a_cotizacion', { productoId: ID_A, cantidad: 1, lista: 2 }],
    ['buscar_productos', { texto: 'silla', clienteId: ID_B }],
  ])('%s rechaza una clave de más sin ejecutar nada', async (herramienta, entrada) => {
    const implementacion = impl();
    const { resultado } = await turno(herramienta, entrada, implementacion);
    expect(salida(resultado)).toMatchObject({ type: 'tool-error' });
    expect(implementacion.precioParaCliente).not.toHaveBeenCalled();
    expect(implementacion.agregarACotizacion).not.toHaveBeenCalled();
    expect(implementacion.buscarProductos).not.toHaveBeenCalled();
  });

  it.each([
    ['compatibilidad_partes sin ids', 'compatibilidad_partes', {}],
    [
      'agregar_a_cotizacion con producto y paquete',
      'agregar_a_cotizacion',
      { productoId: ID_A, paqueteId: ID_B, cantidad: 1 },
    ],
    ['agregar_a_cotizacion sin id', 'agregar_a_cotizacion', { cantidad: 1 }],
    [
      'agregar_a_cotizacion con cantidad negativa',
      'agregar_a_cotizacion',
      { productoId: ID_A, cantidad: -1 },
    ],
    ['precio_para_cliente con un id que no es UUID', 'precio_para_cliente', { ids: ['EVO-260'] }],
    ['politicas con un tema que no existe', 'politicas', { tema: 'DESCUENTOS' }],
  ])('rechaza %s', async (_, herramienta, entrada) => {
    const { resultado } = await turno(herramienta, entrada, impl());
    expect(salida(resultado)).toMatchObject({ type: 'tool-error' });
  });

  describe('precio_para_cliente', () => {
    it('por defecto el modelo no ve el valor, solo si hay precio', async () => {
      const { resultado, vioElModelo } = await turno(
        'precio_para_cliente',
        { ids: [ID_A, ID_B] },
        impl(),
      );
      expect(vioElModelo).not.toContain(String(PRECIO_SECRETO));
      expect(vioElModelo).toContain('tienePrecio');
      // Tampoco el resultado (lo que se guarda y viaja a la web): la web pide el valor aparte.
      expect(JSON.stringify(salida(resultado))).not.toContain(String(PRECIO_SECRETO));
      expect(salida(resultado)).toMatchObject({
        precios: [
          { id: ID_A, tipo: 'producto', tienePrecio: true },
          { id: ID_B, tipo: 'paquete', tienePrecio: false },
        ],
      });
    });

    it('un historial rearmado sin las herramientas tampoco trae el valor', async () => {
      const { resultado } = await turno('precio_para_cliente', { ids: [ID_A] }, impl());
      const mensajes = await convertToModelMessages([
        {
          role: 'assistant',
          parts: [
            {
              type: 'tool-precio_para_cliente',
              toolCallId: 'llamada-1',
              state: 'output-available',
              input: { ids: [ID_A] },
              output: salida(resultado),
            },
          ],
        },
      ]);
      expect(JSON.stringify(mensajes)).toContain('tienePrecio');
      expect(JSON.stringify(mensajes)).not.toContain(String(PRECIO_SECRETO));
    });

    it('si se configura, el modelo ve el valor', async () => {
      const { vioElModelo } = await turno('precio_para_cliente', { ids: [ID_A] }, impl(), {
        preciosVisiblesAlModelo: true,
      });
      expect(vioElModelo).toContain(String(PRECIO_SECRETO));
    });
  });

  describe('errores', () => {
    it('un error interno llega al modelo como NO_DISPONIBLE, sin detalles', async () => {
      const alFallar = vi.fn();
      const implementacion = impl({
        buscarProductos: vi
          .fn()
          .mockRejectedValue(new Error('relation "Product" password=secreta host=postgres')),
      });
      const { resultado, vioElModelo } = await turno(
        'buscar_productos',
        { texto: 'silla' },
        implementacion,
        { alFallar },
      );
      expect(salida(resultado)).toMatchObject({ error: { codigo: 'NO_DISPONIBLE' } });
      expect(vioElModelo).not.toMatch(/Product|secreta|postgres/);
      expect(alFallar).toHaveBeenCalledWith({
        herramienta: 'buscar_productos',
        error: expect.any(Error) as Error,
      });
    });

    it('un ErrorDeHerramienta llega tal cual y no se registra como falla', async () => {
      const alFallar = vi.fn();
      const implementacion = impl({
        disponibilidad: vi
          .fn()
          .mockRejectedValue(new ErrorDeHerramienta('ENTRADA_INVALIDA', 'Ids repetidos.')),
      });
      const { resultado } = await turno('disponibilidad', { ids: [ID_A] }, implementacion, {
        alFallar,
      });
      expect(salida(resultado)).toEqual({
        error: { codigo: 'ENTRADA_INVALIDA', mensaje: 'Ids repetidos.' },
      });
      expect(alFallar).not.toHaveBeenCalled();
    });

    it('obtener_producto sin ficha devuelve NO_ENCONTRADO', async () => {
      const { resultado } = await turno('obtener_producto', { id: ID_A }, impl());
      expect(salida(resultado)).toMatchObject({ error: { codigo: 'NO_ENCONTRADO' } });
    });
  });

  describe('politicas', () => {
    it('devuelve el texto literal con su fuente', async () => {
      const { resultado } = await turno(
        'politicas',
        { tema: 'CONDICIONES', subtema: 'TIEMPOS_DE_ENTREGA' },
        impl(),
      );
      expect(salida(resultado)).toEqual({
        tema: 'CONDICIONES',
        subtema: 'TIEMPOS_DE_ENTREGA',
        titulo: 'CONDICIONES COMERCIALES',
        texto: 'TIEMPOS DE ENTREGA: Sujeto a programación de despacho.',
        fuente: 'Catálogo de productos (PDF), página 2',
      });
    });

    it('un subtema de otro tema es ENTRADA_INVALIDA', async () => {
      const { resultado } = await turno(
        'politicas',
        { tema: 'ADVERTENCIAS', subtema: 'PAGOS' },
        impl(),
      );
      expect(salida(resultado)).toMatchObject({ error: { codigo: 'ENTRADA_INVALIDA' } });
    });
  });

  it('pasa a la implementación solo la entrada validada', async () => {
    const implementacion = impl();
    await turno('agregar_a_cotizacion', { paqueteId: ID_B, cantidad: 3 }, implementacion);
    expect(implementacion.agregarACotizacion).toHaveBeenCalledWith({
      paqueteId: ID_B,
      cantidad: 3,
    });
  });
});
