import {
  crearClientePrisma,
  embeddingsPendientes,
  type ConsultasEmbeddings,
} from '@interoffice/db';
import { afterAll, describe, expect, it } from 'vitest';
import { actualizarEmbeddings, buscarPorTexto } from './embeddings.js';
import { crearGeneradorFalso } from './generador-falso.prueba.js';

/**
 * Contra PostgreSQL + pgvector real, con el seed ficticio cargado (job de integración de CI):
 * PRUEBAS_BD=1 y DATABASE_URL con el rol de la aplicación. Todo corre en una transacción que se
 * deshace, así que no toca los embeddings que ya existan.
 */
const conBd = process.env['PRUEBAS_BD'] === '1' && !!process.env['DATABASE_URL'];

class Deshacer extends Error {}

describe.skipIf(!conBd)('embeddings contra la BD (rol de la aplicación)', () => {
  const prisma = crearClientePrisma(process.env['DATABASE_URL'] ?? '', { maxConexiones: 1 });
  afterAll(() => prisma.$disconnect());

  /** Corre la prueba en una transacción y la deshace al final. */
  async function enTransaccion(prueba: (tx: ConsultasEmbeddings) => Promise<void>) {
    await expect(
      prisma.$transaction(
        async (tx) => {
          await prueba(tx);
          throw new Deshacer();
        },
        { timeout: 60_000 },
      ),
    ).rejects.toBeInstanceOf(Deshacer);
  }

  it('calcula todos, no repite los que están al día y encuentra el producto exacto', async () => {
    await enTransaccion(async (tx) => {
      const generador = crearGeneradorFalso();
      const total = await tx.product.count();
      expect(total).toBeGreaterThan(100);

      expect(await actualizarEmbeddings(tx, generador)).toEqual({ actualizados: total });
      expect(await embeddingsPendientes(tx, generador.modelo)).toEqual([]);
      expect(await actualizarEmbeddings(tx, generador)).toEqual({ actualizados: 0 });

      // Con el texto exacto de un producto, ese producto sale primero y a distancia ~0.
      const [pendiente] = await embeddingsPendientes(tx, 'prueba:otro-modelo');
      const producto = await tx.product.findUniqueOrThrow({
        where: { id: pendiente!.productId },
        select: { referencia: true },
      });
      const [primero] = await buscarPorTexto(tx, generador, pendiente!.texto, 3);
      expect(primero?.referencia).toBe(producto.referencia);
      expect(primero?.distancia).toBeLessThan(1e-6);

      // Otro modelo no ve estos embeddings: la búsqueda filtra por modelo.
      expect(await buscarPorTexto(tx, crearGeneradorFalso('prueba:otro'), 'silla')).toEqual([]);

      // Un producto inactivo no sale en la búsqueda.
      await tx.product.update({ where: { id: pendiente!.productId }, data: { activo: false } });
      const sinInactivo = await buscarPorTexto(tx, generador, pendiente!.texto, 50);
      expect(sinInactivo.map((p) => p.productId)).not.toContain(pendiente!.productId);
    });
  });

  it('si cambia el texto del producto, solo ese se recalcula', async () => {
    await enTransaccion(async (tx) => {
      const generador = crearGeneradorFalso();
      await actualizarEmbeddings(tx, generador);
      const producto = await tx.product.findFirstOrThrow({
        select: { id: true, descripcion: true },
      });
      await tx.product.update({
        where: { id: producto.id },
        data: { descripcion: `${producto.descripcion} (cambio de prueba)` },
      });
      const pendientes = await embeddingsPendientes(tx, generador.modelo);
      expect(pendientes.map((p) => p.productId)).toEqual([producto.id]);
    });
  });

  it('la BD rechaza un hash o un modelo mal formados', async () => {
    await enTransaccion(async (tx) => {
      const producto = await tx.product.findFirstOrThrow({ select: { id: true } });
      const vector = `[${new Array(1536).fill(0.1).join(',')}]`;
      const insertar = (modelo: string, hash: string) =>
        tx.$executeRaw`INSERT INTO "ProductEmbedding" ("productId", "modelo", "hashTexto", "vector")
          VALUES (${producto.id}::uuid, ${modelo}, ${hash}, ${vector}::vector)`;
      await expect(insertar('openai:x', 'no-es-hash')).rejects.toThrow(/hash_sha256/);
    });
    await enTransaccion(async (tx) => {
      const producto = await tx.product.findFirstOrThrow({ select: { id: true } });
      const vector = `[${new Array(1536).fill(0.1).join(',')}]`;
      await expect(
        tx.$executeRaw`INSERT INTO "ProductEmbedding" ("productId", "modelo", "hashTexto", "vector")
          VALUES (${producto.id}::uuid, ${'sin-proveedor'}, ${'a'.repeat(64)}, ${vector}::vector)`,
      ).rejects.toThrow(/modelo_con_proveedor/);
    });
  });
});
