/**
 * Seed de DATOS FICTICIOS (tarea 2.2): catálogo, listas 1 y 2, paquetes, stock, imágenes,
 * compatibilidades y 65 clientes, todo marcado `esPrueba`. Lee context/data.
 *
 * Uso:  pnpm db:semilla   (con las migraciones aplicadas)
 *
 * - Usa DATABASE_URL, el rol de la aplicación: el seed solo necesita DML.
 * - Es idempotente: actualiza por clave natural; correrlo dos veces no duplica nada.
 * - Todo va en una transacción: si algo falla, no queda nada a medias.
 * - Se niega a correr en producción o si ya hay datos reales (esPrueba = false), para no
 *   mezclar datos ficticios con los reales (context/README.md, regla de oro).
 */
import { existsSync, readFileSync } from 'node:fs';
import { crearClientePrisma } from '../src/cliente.js';
import { REGLAS_COMPATIBILIDAD } from './compatibilidades.js';
import { leerCsv } from './csv.js';
import { construirSemilla } from './transformar.js';

const RAIZ = new URL('../../../', import.meta.url);
const envRaiz = new URL('.env', RAIZ);
if (existsSync(envRaiz)) process.loadEnvFile(envRaiz);

/** Hojas del Excel de origen (context/07). */
const LISTAS = [
  {
    numero: 1,
    nombre: 'CLIENTE FINAL',
    descripcion: 'Lista por defecto: clientes no registrados o recién registrados.',
    esDefault: true,
    requiereOtp: false,
  },
  {
    numero: 2,
    nombre: 'CLIENTE FINAL REPETITIVO',
    descripcion: 'Clientes repetitivos asignados por Interoffice. Exige OTP al correo registrado.',
    esDefault: false,
    requiereOtp: true,
  },
] as const;
const VIGENCIA = 'ABRIL 2026';

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('El seed ficticio no corre en producción.');
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL (rol de la aplicación).');

  const csv = (archivo: string) =>
    leerCsv(readFileSync(new URL(`context/data/${archivo}`, RAIZ), 'utf8'));
  const s = construirSemilla({
    listas: csv('listas-precios.csv'),
    stock: csv('stock-ficticio.csv'),
    catalogo: csv('catalogo.csv'),
    clientes: csv('clientes-ficticios.csv'),
    reglas: REGLAS_COMPATIBILIDAD,
  });

  const prisma = crearClientePrisma(url, { maxConexiones: 2 });
  try {
    const reales = {
      clientes: await prisma.client.count({ where: { esPrueba: false } }),
      productos: await prisma.product.count({ where: { esPrueba: false } }),
      listas: await prisma.priceList.count({ where: { esPrueba: false } }),
    };
    if (reales.clientes + reales.productos + reales.listas > 0) {
      throw new Error(
        `Hay datos reales (${JSON.stringify(reales)}): el seed ficticio no se mezcla con ellos.`,
      );
    }

    await prisma.$transaction(
      async (tx) => {
        // ── Categorías y listas ──
        const categoriaId = new Map<string, string>();
        for (const c of s.categorias) {
          const r = await tx.category.upsert({
            where: { slug: c.slug },
            create: c,
            update: { nombre: c.nombre, orden: c.orden },
          });
          categoriaId.set(c.slug, r.id);
        }
        const listaId = new Map<number, string>();
        for (const l of LISTAS) {
          const datos = { ...l, vigencia: VIGENCIA, esPrueba: true };
          const r = await tx.priceList.upsert({
            where: { numero: l.numero },
            create: datos,
            update: datos,
          });
          listaId.set(l.numero, r.id);
        }

        // ── Productos (clave natural: código + referencia) e imágenes ──
        const productoId = new Map<number, string>();
        for (const p of s.productos) {
          const datos = {
            codigo: p.codigo,
            referencia: p.referencia,
            nombre: p.nombre,
            familia: p.familia,
            alias: p.alias,
            tipo: p.tipo,
            categoryId: categoriaId.get(p.categoriaSlug)!,
            descripcion: p.descripcion,
            atributos: p.atributos,
            estado: p.estado,
            stock: p.stock,
            disponibleDesde: p.disponibleDesde ? new Date(`${p.disponibleDesde}T00:00:00Z`) : null,
            notaStock: p.notaStock,
            activo: true,
            filaOrigen: p.fila,
            esPrueba: true,
          };
          const existente = await tx.product.findFirst({
            where: { codigo: p.codigo, referencia: p.referencia },
            select: { id: true },
          });
          const r = existente
            ? await tx.product.update({ where: { id: existente.id }, data: datos })
            : await tx.product.create({ data: datos });
          productoId.set(p.fila, r.id);

          await tx.productImage.deleteMany({ where: { productId: r.id } });
          if (p.imagenes.length > 0) {
            await tx.productImage.createMany({
              data: p.imagenes.map((i) => ({ ...i, productId: r.id })),
            });
          }
        }

        // ── Paquetes ──
        const paqueteId = new Map<string, string>();
        for (const q of s.paquetes) {
          const r = await tx.productBundle.upsert({
            where: { clave: q.clave },
            create: { clave: q.clave, nombre: q.nombre, esPrueba: true },
            update: { nombre: q.nombre, esPrueba: true },
          });
          paqueteId.set(q.clave, r.id);
          await tx.bundleItem.deleteMany({ where: { bundleId: r.id } });
          await tx.bundleItem.createMany({
            data: q.filas.map((fila, orden) => ({
              bundleId: r.id,
              productId: productoId.get(fila)!,
              orden,
            })),
          });
        }

        // ── Precios (COP sin IVA) ──
        for (const x of s.precios) {
          const priceListId = listaId.get(x.lista)!;
          if (x.fila !== null) {
            const productId = productoId.get(x.fila)!;
            await tx.priceListItem.upsert({
              where: { priceListId_productId: { priceListId, productId } },
              create: { priceListId, productId, precio: x.precio },
              update: { precio: x.precio },
            });
          } else {
            const bundleId = paqueteId.get(x.paquete!)!;
            await tx.priceListItem.upsert({
              where: { priceListId_bundleId: { priceListId, bundleId } },
              create: { priceListId, bundleId, precio: x.precio },
              update: { precio: x.precio },
            });
          }
        }

        // ── Compatibilidades ──
        for (const c of s.compatibilidades) {
          const parteId = productoId.get(c.parteFila)!;
          const productoIdDestino = productoId.get(c.productoFila)!;
          await tx.productCompatibility.upsert({
            where: { parteId_productoId: { parteId, productoId: productoIdDestino } },
            create: {
              parteId,
              productoId: productoIdDestino,
              fuente: c.fuente,
              verificado: c.verificado,
            },
            update: { fuente: c.fuente, verificado: c.verificado },
          });
        }

        // ── Clientes ficticios ──
        for (const c of s.clientes) {
          const datos = {
            tipo: c.tipo,
            tipoDoc: c.tipoDoc,
            documento: c.documento,
            dv: c.dv,
            nombre: c.nombre,
            email: c.email,
            priceListId: listaId.get(c.lista)!,
            origen: 'SEED' as const,
            esPrueba: true,
          };
          await tx.client.upsert({
            where: { tipoDoc_documento: { tipoDoc: c.tipoDoc, documento: c.documento } },
            create: datos,
            update: datos,
          });
        }

        // Auditoría: solo conteos, sin datos personales (docs/03 §5).
        await tx.auditLog.create({
          data: {
            accion: 'SEED_FICTICIO',
            entidad: 'Semilla',
            despues: {
              categorias: s.categorias.length,
              productos: s.productos.length,
              paquetes: s.paquetes.length,
              precios: s.precios.length,
              compatibilidades: s.compatibilidades.length,
              clientes: s.clientes.length,
            },
          },
        });
      },
      { timeout: 120_000, maxWait: 10_000 },
    );

    console.info(
      `Seed ficticio aplicado: ${s.categorias.length} categorías, ${s.productos.length} productos, ` +
        `${s.paquetes.length} paquetes, ${s.precios.length} precios, ` +
        `${s.compatibilidades.length} compatibilidades y ${s.clientes.length} clientes (todo esPrueba).`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
