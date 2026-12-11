import { describe, expect, it } from 'vitest';
import type { ConsultasEmbeddings } from './embeddings.js';
import {
  buscarProductosCercanos,
  DIMENSIONES_EMBEDDING,
  hashDeEmbedding,
  literalDeVector,
  textoParaEmbedding,
} from './embeddings.js';

/** Basado en DC-660.N1 SIN BRAZO del seed, recortado (context/03 y la lista). */
const DC_660 = {
  nombre: 'DC-660.N1 SIN BRAZO',
  referencia: 'DC-660.N1 SIN BRAZO',
  familia: 'DC-660',
  alias: ['DC-660'],
  tipo: 'SILLA',
  categoria: 'SILLAS CAJERO',
  descripcion: 'SILLA CAJERO. TAPIZADO ESCOCIA. ESPALDAR MEDIO. SIN BRAZOS.',
  atributos: {
    brazo: 'SIN BRAZO',
    catalogo: { pagina: '11–12', seccion: 'Sillas cajero' },
    mecanismo: 'MS',
    caracteristicas: ['Silla cajero espaldar medio', 'Columna cajero', 'Deslizadores'],
    mecanismosDelModelo: ['MS', 'MB2'],
  },
};

describe('textoParaEmbedding', () => {
  it('describe el producto con la lista y el catálogo', () => {
    expect(textoParaEmbedding(DC_660)).toBe(
      [
        'DC-660.N1 SIN BRAZO',
        'Tipo: SILLA. Categoría: SILLAS CAJERO.',
        'Modelo: DC-660.',
        'SILLA CAJERO. TAPIZADO ESCOCIA. ESPALDAR MEDIO. SIN BRAZOS.',
        'Sección del catálogo: Sillas cajero.',
        'Características: Silla cajero espaldar medio; Columna cajero; Deslizadores.',
        'Mecanismo: MS.',
        'Brazo: SIN BRAZO.',
        'Mecanismos del modelo: MS; MB2.',
      ].join('\n'),
    );
  });

  it('no lleva la página del catálogo ni atributos desconocidos o mal formados', () => {
    const texto = textoParaEmbedding({
      ...DC_660,
      nombre: 'PRANNA',
      referencia: 'PRANNA (ADICIONAL)',
      familia: null,
      alias: ['PRANNA', ' '],
      atributos: { catalogo: 'x', caracteristicas: ['ok', 3, ''], precio: 100, mecanismo: {} },
    });
    expect(texto).toBe(
      [
        'PRANNA',
        'Referencia: PRANNA (ADICIONAL).',
        'Tipo: SILLA. Categoría: SILLAS CAJERO.',
        'SILLA CAJERO. TAPIZADO ESCOCIA. ESPALDAR MEDIO. SIN BRAZOS.',
        'Características: ok.',
      ].join('\n'),
    );
    expect(textoParaEmbedding({ ...DC_660, atributos: null })).not.toMatch(/Características/);
  });

  it('colapsa espacios y saltos de línea dentro de cada parte', () => {
    expect(textoParaEmbedding({ ...DC_660, descripcion: '  SILLA \n  CAJERO  ' })).toContain(
      '\nSILLA CAJERO\n',
    );
  });
});

describe('hashDeEmbedding', () => {
  it('cambia con el texto o con el modelo', () => {
    const base = hashDeEmbedding('openai:text-embedding-3-small', 'silla');
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(hashDeEmbedding('openai:text-embedding-3-small', 'silla')).toBe(base);
    expect(hashDeEmbedding('openai:text-embedding-3-large', 'silla')).not.toBe(base);
    expect(hashDeEmbedding('openai:text-embedding-3-small', 'silla ')).not.toBe(base);
  });
});

describe('literalDeVector', () => {
  const vector = Array.from({ length: DIMENSIONES_EMBEDDING }, (_, i) => i / 10_000);

  it('escribe el vector para ::vector', () => {
    const literal = literalDeVector(vector);
    expect(literal.startsWith('[0,0.0001,0.0002,')).toBe(true);
    expect(literal.endsWith(',0.1535]')).toBe(true);
  });

  it('exige las dimensiones de la columna y números finitos', () => {
    expect(() => literalDeVector(vector.slice(1))).toThrow(RangeError);
    expect(() => literalDeVector([...vector.slice(1), Number.NaN])).toThrow(/finitos/);
    expect(() => literalDeVector([...vector.slice(1), -Infinity])).toThrow(/finitos/);
  });
});

describe('buscarProductosCercanos', () => {
  it('rechaza un límite fuera de 1–50 antes de consultar', async () => {
    const sinBd = {} as ConsultasEmbeddings;
    const vector = new Array<number>(DIMENSIONES_EMBEDDING).fill(0);
    for (const limite of [0, 51, 2.5]) {
      await expect(
        buscarProductosCercanos(sinBd, vector, { modelo: 'x:y', limite }),
      ).rejects.toThrow(RangeError);
    }
  });
});
