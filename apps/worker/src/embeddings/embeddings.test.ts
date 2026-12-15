import type { ConsultasEmbeddings } from '@interoffice/db';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { actualizarEmbeddings, buscarPorTexto } from './embeddings.js';
import { crearGeneradorFalso } from './generador-falso.prueba.js';

const bd = vi.hoisted(() => ({
  embeddingsPendientes: vi.fn(),
  guardarEmbedding: vi.fn(),
  buscarProductosCercanos: vi.fn(),
}));
vi.mock('@interoffice/db', () => ({
  ...bd,
  DIMENSIONES_EMBEDDING: 1536,
  LIMITE_MAXIMO_BUSQUEDA: 50,
}));

const prisma = {} as ConsultasEmbeddings;
const pendiente = (n: number) => ({ productId: `id-${n}`, texto: `producto ${n}`, hash: `h${n}` });

beforeEach(() => {
  vi.clearAllMocks();
  bd.guardarEmbedding.mockResolvedValue(undefined);
  bd.buscarProductosCercanos.mockResolvedValue([]);
});

describe('actualizarEmbeddings', () => {
  it('pide al proveedor solo los pendientes, por lotes, y los guarda con su hash', async () => {
    bd.embeddingsPendientes.mockResolvedValue([1, 2, 3, 4, 5].map(pendiente));
    const generador = crearGeneradorFalso();
    const resultado = await actualizarEmbeddings(prisma, generador, { tamanoLote: 2 });

    expect(resultado).toEqual({ actualizados: 5 });
    expect(bd.embeddingsPendientes).toHaveBeenCalledWith(prisma, 'prueba:palabras');
    expect(generador.llamadas).toEqual([
      ['producto 1', 'producto 2'],
      ['producto 3', 'producto 4'],
      ['producto 5'],
    ]);
    expect(bd.guardarEmbedding).toHaveBeenCalledTimes(5);
    expect(bd.guardarEmbedding).toHaveBeenLastCalledWith(prisma, {
      productId: 'id-5',
      modelo: 'prueba:palabras',
      hash: 'h5',
      vector: expect.any(Array) as unknown,
    });
  });

  it('sin pendientes no llama al proveedor', async () => {
    bd.embeddingsPendientes.mockResolvedValue([]);
    const generador = crearGeneradorFalso();
    expect(await actualizarEmbeddings(prisma, generador)).toEqual({ actualizados: 0 });
    expect(generador.llamadas).toEqual([]);
  });

  it('se detiene si el proveedor devuelve menos vectores', async () => {
    bd.embeddingsPendientes.mockResolvedValue([1, 2].map(pendiente));
    const generador = { ...crearGeneradorFalso(), generar: () => Promise.resolve([[0]]) };
    await expect(actualizarEmbeddings(prisma, generador)).rejects.toThrow(/menos embeddings/);
  });

  it('rechaza un modelo de otras dimensiones antes de tocar la BD', async () => {
    const generador = { ...crearGeneradorFalso(), dimensiones: 768 };
    await expect(actualizarEmbeddings(prisma, generador)).rejects.toThrow(/migración/);
    expect(bd.embeddingsPendientes).not.toHaveBeenCalled();
  });
});

describe('buscarPorTexto', () => {
  it('busca con el vector de la consulta limpia y el modelo del generador', async () => {
    const generador = crearGeneradorFalso();
    await buscarPorTexto(prisma, generador, '  silla \n cajero ', 5);
    expect(generador.llamadas).toEqual([['silla cajero']]);
    expect(bd.buscarProductosCercanos).toHaveBeenCalledWith(prisma, expect.any(Array), {
      modelo: 'prueba:palabras',
      limite: 5,
    });
  });

  it('rechaza una consulta vacía o muy larga sin llamar al proveedor', async () => {
    const generador = crearGeneradorFalso();
    await expect(buscarPorTexto(prisma, generador, ' \n ')).rejects.toThrow(/vacía/);
    await expect(buscarPorTexto(prisma, generador, 'x'.repeat(1_001))).rejects.toThrow(/larga/);
    for (const limite of [Number.NaN, 0, 51]) {
      await expect(buscarPorTexto(prisma, generador, 'silla', limite)).rejects.toThrow(/límite/);
    }
    expect(generador.llamadas).toEqual([]);
  });
});
