/**
 * Seed de DATOS FICTICIOS (tarea 2.2): catálogo, precios de las listas 1 y 2, paquetes, stock,
 * imágenes, compatibilidades y 65 clientes, todo marcado `esPrueba`. Lee context/data. Las listas
 * son estructura (las crea la migración `listas_base`, esPrueba = false): el seed solo les pone
 * la vigencia y sus precios.
 *
 * Uso:  pnpm db:semilla   (con las migraciones aplicadas)
 *
 * - Usa DATABASE_URL, el rol de la aplicación: el seed solo necesita DML.
 * - Es idempotente: actualiza por clave natural; correrlo dos veces no duplica nada.
 * - Todo va en una transacción: si algo falla, no queda nada a medias.
 * - Solo corre con NODE_ENV=development|test y contra una base local (guardas.ts).
 * - Se niega si ya hay datos reales (esPrueba = false), para no mezclar datos ficticios con
 *   los reales (context/README.md, regla de oro). Lo comprueba dentro de la transacción, con
 *   un candado, para no competir con un importador.
 */
import { existsSync, readFileSync } from 'node:fs';
import { crearClientePrisma } from '../src/cliente.js';
import { REGLAS_COMPATIBILIDAD } from './compatibilidades.js';
import { leerCsv } from './csv.js';
import { validarEntornoSemilla } from './guardas.js';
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
  const url = validarEntornoSemilla(process.env);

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
    await prisma.$transaction(
      async (tx) => {
        // Un solo seed a la vez, y nada de datos reales (comprobado dentro de la transacción).
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('interoffice_semilla'))`;
        const reales = {
          clientes: await tx.client.count({ where: { esPrueba: false } }),
          productos: await tx.product.count({ where: { esPrueba: false } }),
          paquetes: await tx.productBundle.count({ where: { esPrueba: false } }),
        };
        if (Object.values(reales).some((n) => n > 0)) {
          throw new Error(
            `Hay datos reales (${JSON.stringify(reales)}): el seed ficticio no se mezcla con ellos.`,
          );
        }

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
          const r = await tx.priceList.upsert({
            where: { numero: l.numero },
            create: { ...l, vigencia: VIGENCIA },
            update: { vigencia: VIGENCIA },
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

        // Lo que ya no está en las fuentes se desactiva (no se borra: puede estar en historial).
        await tx.product.updateMany({
          where: { esPrueba: true, id: { notIn: [...productoId.values()] } },
          data: { activo: false },
        });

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

        await tx.productBundle.deleteMany({
          where: { esPrueba: true, clave: { notIn: [...paqueteId.keys()] } },
        });

        // ── Precios (COP sin IVA) y compatibilidades: se reemplazan completos, así un precio o
        // una compatibilidad que sale de las fuentes no queda huérfano en la BD. ──
        await tx.priceListItem.deleteMany({
          where: { OR: [{ producto: { esPrueba: true } }, { paquete: { esPrueba: true } }] },
        });
        await tx.priceListItem.createMany({
          data: s.precios.map((x) => ({
            priceListId: listaId.get(x.lista)!,
            productId: x.fila === null ? null : productoId.get(x.fila)!,
            bundleId: x.paquete === null ? null : paqueteId.get(x.paquete)!,
            precio: x.precio,
          })),
        });

        await tx.productCompatibility.deleteMany({ where: { parte: { esPrueba: true } } });
        await tx.productCompatibility.createMany({
          data: s.compatibilidades.map((c) => ({
            parteId: productoId.get(c.parteFila)!,
            productoId: productoId.get(c.productoFila)!,
            fuente: c.fuente,
            verificado: c.verificado,
          })),
        });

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
