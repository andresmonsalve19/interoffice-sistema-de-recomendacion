import type { LanguageModelV4CallOptions, LanguageModelV4Content } from '@ai-sdk/provider';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it, vi } from 'vitest';
import { ErrorDeIA } from '../gateway/errores.js';
import type { AgentePreparado } from '../gateway/gateway.js';
import type { ModeloConRespaldo } from '../gateway/modelo-con-respaldo.js';
import type { ImplementacionHerramientas } from '../herramientas/esquemas.js';
import { crearHerramientas } from '../herramientas/herramientas.js';
import {
  crearDelegacion,
  entradaArmarCotizacion,
  HERRAMIENTAS_DE_AGENTE,
  herramientasDe,
  productosMencionados,
  referenciaCoincide,
  type RegistroDelegacion,
  type Subagente,
} from './delegacion.js';

const USO = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};
const ID_TREK = '00000000-0000-7000-8000-000000000001';
const ID_RUEDA = '00000000-0000-7000-8000-000000000002';
const ID_OTRA = '00000000-0000-7000-8000-000000000003';

function impl(cambios: Partial<ImplementacionHerramientas> = {}): ImplementacionHerramientas {
  return {
    buscarProductos: vi.fn().mockResolvedValue({
      productos: [
        { id: ID_RUEDA, referencia: 'R-50GOMA(CH)', nombre: 'Rodachina' },
        { id: ID_OTRA, referencia: 'R-50NY', nombre: 'Rodachina nylon' },
      ],
      semantica: true,
    }),
    obtenerProducto: vi.fn().mockResolvedValue(null),
    precioParaCliente: vi.fn().mockResolvedValue([]),
    disponibilidad: vi.fn().mockResolvedValue([]),
    compatibilidadPartes: vi.fn().mockResolvedValue({ partes: [] }),
    agregarACotizacion: vi.fn().mockResolvedValue({
      ok: true,
      lineas: [
        {
          id: ID_TREK,
          tipo: 'producto',
          referencia: 'TREK EJ-280.B2 SIN BRAZO',
          nombre: 'Silla',
          cantidad: 10,
          sujetaAConfirmacion: false,
          motivo: null,
        },
      ],
    }),
    ...cambios,
  };
}

type Paso = LanguageModelV4Content[];

function llamada(nombre: string, entrada: unknown, id = 'l-1'): Paso {
  return [{ type: 'tool-call', toolCallId: id, toolName: nombre, input: JSON.stringify(entrada) }];
}

/** Un modelo que responde los pasos en orden; el último se repite. */
function modeloConPasos(pasos: Paso[], vistos: LanguageModelV4CallOptions[] = []) {
  return new MockLanguageModelV4({
    doGenerate: (opciones) => {
      vistos.push(opciones);
      const contenido = pasos[Math.min(vistos.length - 1, pasos.length - 1)]!;
      const llamaHerramienta = contenido.some((c) => c.type === 'tool-call');
      return Promise.resolve({
        content: contenido,
        finishReason: {
          unified: llamaHerramienta ? ('tool-calls' as const) : ('stop' as const),
          raw: undefined,
        },
        usage: USO,
        warnings: [],
      });
    },
  });
}

function preparado(agente: Subagente, modelo: MockLanguageModelV4): AgentePreparado {
  return {
    agente,
    modelo: modelo as unknown as ModeloConRespaldo,
    system: `prompt de ${agente}`,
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

const opcionesTool = (senal?: AbortSignal) => ({
  toolCallId: 'padre',
  messages: [],
  context: {},
  ...(senal ? { abortSignal: senal } : {}),
});

describe('herramientasDe', () => {
  it('da a cada agente solo sus herramientas', () => {
    const todas = crearHerramientas(impl());
    expect(Object.keys(herramientasDe('REPUESTOS', todas))).toEqual([
      'buscar_productos',
      'obtener_producto',
      'compatibilidad_partes',
    ]);
    expect(Object.keys(herramientasDe('GUARDIAN', todas))).toEqual(['politicas']);
    expect(HERRAMIENTAS_DE_AGENTE.COTIZADOR).toContain('agregar_a_cotizacion');
    expect(HERRAMIENTAS_DE_AGENTE.ASESOR).not.toContain('agregar_a_cotizacion');
  });
});

describe('productosMencionados', () => {
  it('deja solo los productos devueltos que la respuesta nombra', () => {
    const llamadas = [
      {
        herramienta: 'buscar_productos',
        entrada: {},
        salida: {
          productos: [
            { id: ID_RUEDA, referencia: 'R-50GOMA(CH)' },
            { id: ID_OTRA, referencia: 'R-50NY' },
          ],
        },
      },
    ];
    expect(productosMencionados('Le sirve la r-50goma(ch) para cerámica.', llamadas)).toEqual([
      { id: ID_RUEDA, referencia: 'R-50GOMA(CH)' },
    ]);
  });

  it('compara la referencia como palabra completa: PL-MS no nombra al MS', () => {
    const llamadas = [
      {
        herramienta: 'buscar_productos',
        entrada: {},
        salida: {
          productos: [
            { id: ID_RUEDA, referencia: 'MS' },
            { id: ID_OTRA, referencia: 'PL-MS' },
          ],
        },
      },
    ];
    expect(productosMencionados('El plato PL-MS sirve.', llamadas)).toEqual([
      { id: ID_OTRA, referencia: 'PL-MS' },
    ]);
  });

  it('no toma ids de una salida con error ni de texto suelto', () => {
    const llamadas = [{ herramienta: 'x', entrada: {}, salida: { error: { codigo: 'X' } } }];
    expect(productosMencionados(`Use ${ID_RUEDA}`, llamadas)).toEqual([]);
  });
});

describe('crearDelegacion', () => {
  it('consultar_repuestos corre el subagente con sus herramientas y su prompt', async () => {
    const vistos: LanguageModelV4CallOptions[] = [];
    const modelo = modeloConPasos(
      [
        llamada('buscar_productos', { texto: 'rodachina' }),
        [{ type: 'text', text: 'Para cerámica le sirve la R-50GOMA(CH).' }],
      ],
      vistos,
    );
    const registros: RegistroDelegacion[] = [];
    const preparar = vi.fn((agente: Subagente) => Promise.resolve(preparado(agente, modelo)));
    const delegacion = crearDelegacion({
      preparar,
      herramientas: crearHerramientas(impl()),
      alDelegar: (r) => registros.push(r),
    });

    const salida = await delegacion.consultar_repuestos.execute!(
      { consulta: 'Se dañó una rueda, piso de cerámica' },
      opcionesTool(),
    );

    expect(preparar).toHaveBeenCalledWith('REPUESTOS');
    expect(salida).toEqual({
      respuesta: 'Para cerámica le sirve la R-50GOMA(CH).',
      productos: [{ id: ID_RUEDA, referencia: 'R-50GOMA(CH)' }],
    });
    const ofrecidas = (vistos[0]!.tools ?? []).map((t) => t.name);
    expect(ofrecidas).toEqual(['buscar_productos', 'obtener_producto', 'compatibilidad_partes']);
    expect(vistos[0]!.prompt[0]).toMatchObject({ role: 'system', content: 'prompt de REPUESTOS' });
    expect(registros).toHaveLength(1);
    expect(registros[0]).toMatchObject({
      agente: 'REPUESTOS',
      error: null,
      llamadas: [{ herramienta: 'buscar_productos', entrada: { texto: 'rodachina' } }],
      tokensEntrada: 20,
      tokensSalida: 10,
    });
  });

  it('armar_cotizacion pasa los ítems en JSON y devuelve el último carrito', async () => {
    const vistos: LanguageModelV4CallOptions[] = [];
    const modelo = modeloConPasos(
      [
        llamada('agregar_a_cotizacion', { productoId: ID_TREK, cantidad: 10 }),
        [{ type: 'text', text: 'Quedaron 10 TREK EJ-280.B2 SIN BRAZO en el carrito.' }],
      ],
      vistos,
    );
    const implementacion = impl();
    const delegacion = crearDelegacion({
      preparar: (agente) => Promise.resolve(preparado(agente, modelo)),
      herramientas: crearHerramientas(implementacion),
    });

    const salida = await delegacion.armar_cotizacion.execute!(
      {
        items: [{ productoId: ID_TREK, referencia: 'TREK EJ-280.B2 SIN BRAZO', cantidad: 10 }],
        nota: 'sin brazos',
      },
      opcionesTool(),
    );

    expect(implementacion.agregarACotizacion).toHaveBeenCalledWith({
      productoId: ID_TREK,
      cantidad: 10,
    });
    expect(salida).toMatchObject({
      carrito: [{ id: ID_TREK, cantidad: 10 }],
      productos: [],
    });
    const mensaje = JSON.stringify(vistos[0]!.prompt[1]);
    expect(mensaje).toContain(ID_TREK);
    expect(mensaje).toContain('sin brazos');
    expect((vistos[0]!.tools ?? []).map((t) => t.name)).toEqual([
      'obtener_producto',
      'disponibilidad',
      'agregar_a_cotizacion',
    ]);
  });

  it('si el subagente no está configurado, el asesor recibe NO_DISPONIBLE y queda registrado', async () => {
    const registros: RegistroDelegacion[] = [];
    const delegacion = crearDelegacion({
      preparar: () => Promise.reject(new ErrorDeIA('SIN_CONFIGURACION', 'x')),
      herramientas: crearHerramientas(impl()),
      alDelegar: (r) => registros.push(r),
    });
    const salida = await delegacion.consultar_repuestos.execute!(
      { consulta: 'rueda' },
      opcionesTool(),
    );
    expect(salida).toMatchObject({ error: { codigo: 'NO_DISPONIBLE' } });
    expect(registros[0]).toMatchObject({ error: 'SIN_CONFIGURACION', respuesta: null });
  });

  it('una respuesta vacía del subagente cuenta como no disponible', async () => {
    const modelo = modeloConPasos([[{ type: 'text', text: '  ' }]]);
    const delegacion = crearDelegacion({
      preparar: (agente) => Promise.resolve(preparado(agente, modelo)),
      herramientas: crearHerramientas(impl()),
    });
    const salida = await delegacion.consultar_repuestos.execute!(
      { consulta: 'rueda' },
      opcionesTool(),
    );
    expect(salida).toMatchObject({ error: { codigo: 'NO_DISPONIBLE' } });
  });

  it('respeta el tope de pasos del subagente', async () => {
    const vistos: LanguageModelV4CallOptions[] = [];
    const modelo = modeloConPasos([llamada('buscar_productos', { texto: 'x' })], vistos);
    const delegacion = crearDelegacion({
      preparar: (agente) => Promise.resolve(preparado(agente, modelo)),
      herramientas: crearHerramientas(impl()),
      pasosMaximos: 3,
    });
    await delegacion.consultar_repuestos.execute!({ consulta: 'x' }, opcionesTool());
    expect(vistos).toHaveLength(3);
  });

  it('la cancelación del cliente se propaga', async () => {
    const control = new AbortController();
    control.abort();
    const modelo = modeloConPasos([[{ type: 'text', text: 'hola' }]]);
    const delegacion = crearDelegacion({
      preparar: (agente) => Promise.resolve(preparado(agente, modelo)),
      herramientas: crearHerramientas(impl()),
    });
    await expect(
      delegacion.consultar_repuestos.execute!({ consulta: 'x' }, opcionesTool(control.signal)),
    ).rejects.toThrow();
  });

  it('armar_cotizacion rechaza un id que no es de la referencia, sin llamar al cotizador', async () => {
    const preparar = vi.fn();
    const productosPorId = vi
      .fn()
      .mockResolvedValue([{ id: ID_TREK, referencia: 'BR002PP DER', codigo: null }]);
    const delegacion = crearDelegacion({
      preparar,
      herramientas: crearHerramientas(impl()),
      productosPorId,
    });
    const salida = await delegacion.armar_cotizacion.execute!(
      {
        items: [
          { productoId: ID_TREK, referencia: 'BR006PP', cantidad: 10 },
          { productoId: ID_OTRA, referencia: 'R-50NY', cantidad: 1 },
          { paqueteId: ID_RUEDA, referencia: 'Kit', cantidad: 1 },
        ],
      },
      opcionesTool(),
    );
    expect(productosPorId).toHaveBeenCalledWith([ID_TREK, ID_OTRA]);
    expect(preparar).not.toHaveBeenCalled();
    expect(salida).toMatchObject({ error: { codigo: 'ENTRADA_INVALIDA' } });
    const { mensaje } = (salida as { error: { mensaje: string } }).error;
    expect(mensaje).toContain(`el id ${ID_TREK} es de BR002PP DER, no de BR006PP`);
    expect(mensaje).toContain(`no hay un producto con el id ${ID_OTRA}`);
  });

  it('armar_cotizacion cambia el id por el de la referencia exacta y lo dice', async () => {
    const vistos: LanguageModelV4CallOptions[] = [];
    const modelo = modeloConPasos([[{ type: 'text', text: 'Listo.' }]], vistos);
    const delegacion = crearDelegacion({
      preparar: (agente) => Promise.resolve(preparado(agente, modelo)),
      herramientas: crearHerramientas(impl()),
      productosPorId: () =>
        Promise.resolve([{ id: ID_TREK, referencia: 'TREK EJ-281.B2 BR002PP', codigo: null }]),
      productosPorReferencia: () =>
        Promise.resolve([{ id: ID_OTRA, referencia: 'TREK EJ-281.B2 BR006PP', codigo: null }]),
    });
    const salida = await delegacion.armar_cotizacion.execute!(
      { items: [{ productoId: ID_TREK, referencia: 'trek ej-281.b2  br006pp', cantidad: 10 }] },
      opcionesTool(),
    );
    const mensaje = JSON.stringify(vistos[0]!.prompt[1]);
    expect(mensaje).toContain(ID_OTRA);
    expect(mensaje).not.toContain(ID_TREK);
    expect(salida).toMatchObject({ correcciones: [expect.stringContaining(ID_OTRA)] });
  });

  it('armar_cotizacion no corrige si la referencia es de varios productos', async () => {
    const preparar = vi.fn();
    const delegacion = crearDelegacion({
      preparar,
      herramientas: crearHerramientas(impl()),
      productosPorId: () => Promise.resolve([{ id: ID_TREK, referencia: 'X 1', codigo: null }]),
      productosPorReferencia: () =>
        Promise.resolve([
          { id: ID_OTRA, referencia: 'Y 2', codigo: null },
          { id: ID_RUEDA, referencia: 'Y 2', codigo: null },
        ]),
    });
    const salida = await delegacion.armar_cotizacion.execute!(
      { items: [{ productoId: ID_TREK, referencia: 'Y 2', cantidad: 1 }] },
      opcionesTool(),
    );
    expect(preparar).not.toHaveBeenCalled();
    expect(salida).toMatchObject({ error: { codigo: 'ENTRADA_INVALIDA' } });
  });

  it('armar_cotizacion delega si cada id es de su referencia', async () => {
    const modelo = modeloConPasos([[{ type: 'text', text: 'Listo.' }]]);
    const delegacion = crearDelegacion({
      preparar: (agente) => Promise.resolve(preparado(agente, modelo)),
      herramientas: crearHerramientas(impl()),
      productosPorId: () =>
        Promise.resolve([{ id: ID_TREK, referencia: 'TREK EJ-280.B2 SIN BRAZO', codigo: '61' }]),
    });
    const salida = await delegacion.armar_cotizacion.execute!(
      { items: [{ productoId: ID_TREK, referencia: 'silla trek', cantidad: 2 }] },
      opcionesTool(),
    );
    expect(salida).toMatchObject({ respuesta: 'Listo.' });
  });

  it('referenciaCoincide compara palabras de la referencia y el código', () => {
    const br006 = { id: ID_TREK, referencia: 'BR006PP', codigo: '600-123' };
    expect(referenciaCoincide('BR006PP', br006)).toBe(true);
    expect(referenciaCoincide('brazo br006pp', br006)).toBe(true);
    expect(referenciaCoincide('600-123', br006)).toBe(true);
    expect(referenciaCoincide('BR002PP', br006)).toBe(false);
    expect(referenciaCoincide('BR', br006)).toBe(false);
    const br002 = { id: ID_TREK, referencia: 'TREK EJ-281.B2 BR002PP', codigo: null };
    expect(referenciaCoincide('TREK EJ-281.B2 BR006PP', br002)).toBe(false);
    expect(referenciaCoincide('silla trek', br002)).toBe(true);
    expect(referenciaCoincide('TREK EJ-281.B2 BR002PP', br002)).toBe(true);
  });

  it('referenciaCoincide acepta la referencia corta exacta y no la de otro producto', () => {
    expect(referenciaCoincide('ms', { id: ID_TREK, referencia: 'MS', codigo: null })).toBe(true);
    expect(referenciaCoincide('MO-A-5', { id: ID_TREK, referencia: 'MO-A-6', codigo: null })).toBe(
      false,
    );
  });

  it('no pasa de las delegaciones que admite el turno', async () => {
    const modelo = modeloConPasos([[{ type: 'text', text: 'La R-50NY.' }]]);
    const preparar = vi.fn((agente: Subagente) => Promise.resolve(preparado(agente, modelo)));
    const delegacion = crearDelegacion({
      preparar,
      herramientas: crearHerramientas(impl()),
      delegacionesMaximas: 1,
    });
    await delegacion.consultar_repuestos.execute!({ consulta: 'rueda' }, opcionesTool());
    const segunda = await delegacion.consultar_repuestos.execute!(
      { consulta: 'otra' },
      opcionesTool(),
    );
    expect(segunda).toMatchObject({ error: { codigo: 'LIMITE' } });
    expect(preparar).toHaveBeenCalledOnce();
  });

  it('si la revisión de los ítems falla, el asesor recibe NO_DISPONIBLE sin el error', async () => {
    const alFallarRevision = vi.fn();
    const preparar = vi.fn();
    const delegacion = crearDelegacion({
      preparar,
      herramientas: crearHerramientas(impl()),
      productosPorId: () => Promise.reject(new Error('select * from producto')),
      alFallarRevision,
    });
    const salida = await delegacion.armar_cotizacion.execute!(
      { items: [{ productoId: ID_TREK, referencia: 'TREK', cantidad: 1 }] },
      opcionesTool(),
    );
    expect(salida).toMatchObject({ error: { codigo: 'NO_DISPONIBLE' } });
    expect(JSON.stringify(salida)).not.toContain('select');
    expect(alFallarRevision).toHaveBeenCalledOnce();
    expect(preparar).not.toHaveBeenCalled();
  });

  it('si el cotizador falla después de cambiar el carrito, el asesor recibe el carrito', async () => {
    let llamadas = 0;
    const modelo = new MockLanguageModelV4({
      doGenerate: () => {
        llamadas += 1;
        if (llamadas > 1) return Promise.reject(new Error('503'));
        return Promise.resolve({
          content: llamada('agregar_a_cotizacion', { productoId: ID_TREK, cantidad: 10 }),
          finishReason: { unified: 'tool-calls' as const, raw: undefined },
          usage: USO,
          warnings: [],
        });
      },
    });
    const registros: RegistroDelegacion[] = [];
    const delegacion = crearDelegacion({
      preparar: (agente) => Promise.resolve(preparado(agente, modelo)),
      herramientas: crearHerramientas(impl()),
      alDelegar: (r) => registros.push(r),
    });
    const salida = await delegacion.armar_cotizacion.execute!(
      { items: [{ productoId: ID_TREK, referencia: 'TREK', cantidad: 10 }] },
      opcionesTool(),
    );
    expect(salida).toMatchObject({
      error: { codigo: 'NO_DISPONIBLE' },
      carrito: [{ id: ID_TREK, cantidad: 10 }],
    });
    expect(registros[0]).toMatchObject({ error: 'PROVEEDOR', tokensEntrada: 10 });
    expect(registros[0]!.llamadas).toHaveLength(1);
  });

  it('el cotizador solo escribe en el carrito los ids pedidos o sus variantes de la misma referencia', async () => {
    const modelo = modeloConPasos([
      llamada('obtener_producto', { id: ID_TREK }, 'l-1'),
      llamada('agregar_a_cotizacion', { productoId: ID_RUEDA, cantidad: 1 }, 'l-2'),
      llamada('agregar_a_cotizacion', { productoId: ID_OTRA, cantidad: 1 }, 'l-3'),
      [{ type: 'text', text: 'Listo.' }],
    ]);
    const implementacion = impl({
      obtenerProducto: vi.fn().mockResolvedValue({
        id: ID_TREK,
        referencia: 'TREK EJ-281.B2 BR002PP',
        variantes: [
          {
            id: ID_OTRA,
            referencia: 'TREK EJ-281.B2 BR006PP',
            nombre: 'Silla',
            estado: 'DISPONIBLE',
          },
          { id: ID_RUEDA, referencia: 'R-50NY', nombre: 'Rodachina', estado: 'DISPONIBLE' },
        ],
        paquetes: [],
      }),
    });
    const registros: RegistroDelegacion[] = [];
    const delegacion = crearDelegacion({
      preparar: (agente) => Promise.resolve(preparado(agente, modelo)),
      herramientas: crearHerramientas(implementacion),
      alDelegar: (r) => registros.push(r),
    });
    await delegacion.armar_cotizacion.execute!(
      { items: [{ productoId: ID_TREK, referencia: 'silla trek', cantidad: 1 }] },
      opcionesTool(),
    );
    expect(implementacion.agregarACotizacion).toHaveBeenCalledOnce();
    expect(implementacion.agregarACotizacion).toHaveBeenCalledWith({
      productoId: ID_OTRA,
      cantidad: 1,
    });
    expect(registros[0]!.llamadas[1]).toMatchObject({
      salida: { error: { codigo: 'ENTRADA_INVALIDA' } },
    });
  });

  it('el cotizador puede agregar el paquete que sugiere un rechazo SIN_PRECIO', async () => {
    const ID_PAQUETE = '00000000-0000-7000-8000-000000000009';
    const modelo = modeloConPasos([
      llamada('agregar_a_cotizacion', { productoId: ID_TREK, cantidad: 2 }, 'l-1'),
      llamada('agregar_a_cotizacion', { paqueteId: ID_PAQUETE, cantidad: 2 }, 'l-2'),
      [{ type: 'text', text: 'Listo.' }],
    ]);
    const agregar = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        motivo: 'SIN_PRECIO',
        paquetes: [{ id: ID_PAQUETE, nombre: 'Par DER + IZQ' }],
      })
      .mockResolvedValueOnce({ ok: true, lineas: [] });
    const implementacion = impl({ agregarACotizacion: agregar });
    const registros: RegistroDelegacion[] = [];
    const delegacion = crearDelegacion({
      preparar: (agente) => Promise.resolve(preparado(agente, modelo)),
      herramientas: crearHerramientas(implementacion),
      alDelegar: (r) => registros.push(r),
    });
    await delegacion.armar_cotizacion.execute!(
      { items: [{ productoId: ID_TREK, referencia: 'TREK', cantidad: 2 }] },
      opcionesTool(),
    );
    expect(agregar).toHaveBeenCalledTimes(2);
    expect(agregar).toHaveBeenLastCalledWith({ paqueteId: ID_PAQUETE, cantidad: 2 });
    expect(registros[0]!.llamadas[1]).toMatchObject({ salida: { ok: true } });
  });

  it('el cotizador puede agregar una variante que pidió en el mismo paso', async () => {
    const modelo = modeloConPasos([
      [
        ...llamada('obtener_producto', { id: ID_TREK }, 'l-1'),
        ...llamada('agregar_a_cotizacion', { productoId: ID_OTRA, cantidad: 1 }, 'l-2'),
      ],
      [{ type: 'text', text: 'Listo.' }],
    ]);
    let soltar: () => void = () => undefined;
    const ficha = {
      id: ID_TREK,
      referencia: 'TREK EJ-281.B2 BR002PP',
      variantes: [
        {
          id: ID_OTRA,
          referencia: 'TREK EJ-281.B2 BR006PP',
          nombre: 'Silla',
          estado: 'DISPONIBLE',
        },
      ],
      paquetes: [],
    };
    // La ficha tarda: `agregar` corre antes de que llegue.
    const obtenerProducto = vi.fn(
      () => new Promise((resolver) => (soltar = () => resolver(ficha))),
    );
    const implementacion = impl({
      obtenerProducto: obtenerProducto as ImplementacionHerramientas['obtenerProducto'],
    });
    const delegacion = crearDelegacion({
      preparar: (agente) => Promise.resolve(preparado(agente, modelo)),
      herramientas: crearHerramientas(implementacion),
    });
    const corrida = delegacion.armar_cotizacion.execute!(
      { items: [{ productoId: ID_TREK, referencia: 'silla trek', cantidad: 1 }] },
      opcionesTool(),
    );
    await vi.waitFor(() => expect(obtenerProducto).toHaveBeenCalled());
    soltar();
    await corrida;
    expect(implementacion.agregarACotizacion).toHaveBeenCalledWith({
      productoId: ID_OTRA,
      cantidad: 1,
    });
  });

  it('los esquemas rechazan ítems sin id o con los dos ids', () => {
    const esquema = entradaArmarCotizacion;
    expect(esquema.safeParse({ items: [{ referencia: 'X', cantidad: 1 }] }).success).toBe(false);
    expect(
      esquema.safeParse({
        items: [{ productoId: ID_TREK, paqueteId: ID_RUEDA, referencia: 'X', cantidad: 1 }],
      }).success,
    ).toBe(false);
    expect(
      esquema.safeParse({ items: [{ productoId: ID_TREK, referencia: 'X', cantidad: 1 }] }).success,
    ).toBe(true);
  });
});
