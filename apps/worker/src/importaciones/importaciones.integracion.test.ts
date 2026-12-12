import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crearClientePrisma, type ClientePrisma } from '@interoffice/db';
import {
  crearPlantilla,
  PLANTILLA_CLIENTES,
  PLANTILLA_LISTA,
  PLANTILLA_STOCK,
  type Plantilla,
} from '@interoffice/importacion';
import type { VistaPreviaImportacion } from '@interoffice/shared';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conPuntosDeGuardado } from '../pruebas/puntos-de-guardado.prueba.js';
import {
  analizar,
  aplicar,
  limpiar,
  MENSAJE_INTERRUMPIDA,
  recuperarInterrumpidas,
  type OpcionesProceso,
} from './procesar.js';

/**
 * El flujo del worker contra PostgreSQL real con el seed ficticio (PRUEBAS_BD=1 y DATABASE_URL
 * con el rol de la aplicación). Cada prueba corre en una transacción que se deshace.
 */
const conBd = process.env['PRUEBAS_BD'] === '1' && !!process.env['DATABASE_URL'];

class Deshacer extends Error {}

/** Llena la hoja de la plantilla desde la fila 2, como haría el usuario. */
async function excel(plantilla: Plantilla, filas: readonly ExcelJS.CellValue[][]) {
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load((await crearPlantilla(plantilla)) as unknown as ArrayBuffer);
  const hoja = libro.getWorksheet(plantilla.hoja)!;
  filas.forEach((f, i) => {
    hoja.getRow(i + 2).values = f;
  });
  return Buffer.from(await libro.xlsx.writeBuffer());
}

// Cada prueba lee el Excel en un hilo aislado y aplica en una transacción: con el paquete
// entero en paralelo, los 5 s de Vitest no alcanzan.
describe.skipIf(!conBd)('importación masiva contra la BD', { timeout: 30_000 }, () => {
  const prisma = crearClientePrisma(process.env['DATABASE_URL'] ?? '', { maxConexiones: 2 });
  let dir: string;
  let op: OpcionesProceso;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'importaciones-'));
    op = { dir, hoy: '2026-12-11' };
  });
  afterAll(async () => {
    await prisma.$disconnect();
    await rm(dir, { recursive: true, force: true });
  });

  interface Contexto {
    bd: ClientePrisma;
    adminId: string;
    /** Guarda el archivo y crea el job `PENDIENTE`, como la API. */
    subir: (
      archivo: Buffer,
      datos: {
        tipo: 'CLIENTES' | 'STOCK' | 'LISTA';
        modo?: 'UPSERT' | 'REEMPLAZO';
        priceListId?: string;
      },
    ) => Promise<{ id: string; archivoPath: string }>;
    /** Lo que hace la API al aprobar (VISTA_PREVIA → APLICANDO, auditado) y lo que sigue. */
    aplicarJob: (id: string) => Promise<void>;
    job: (id: string) => Promise<{
      estado: string;
      preview: VistaPreviaImportacion | null;
      errores: unknown;
      resultado: unknown;
    }>;
  }

  async function enTransaccion(prueba: (c: Contexto) => Promise<void>) {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const bd = conPuntosDeGuardado(tx as unknown as ClientePrisma);
          const admin = await bd.adminUser.create({
            data: {
              email: 'importaciones@ejemplo.co',
              nombre: 'Admin importaciones',
              passwordHash: 'x',
              totpSecretEnc: new Uint8Array([1]),
              totpKeyVersion: 1,
              totpActivadoAt: new Date(),
            },
            select: { id: true },
          });
          await prueba({
            bd,
            adminId: admin.id,
            async subir(archivo, datos) {
              const archivoPath = `${randomUUID()}.xlsx`;
              await writeFile(join(dir, archivoPath), archivo, { flag: 'wx', mode: 0o640 });
              const job = await bd.importJob.create({
                data: {
                  tipo: datos.tipo,
                  modo: datos.modo ?? 'UPSERT',
                  priceListId: datos.priceListId ?? null,
                  archivoPath,
                  nombreOriginal: 'prueba.xlsx',
                  archivoSha256: createHash('sha256').update(archivo).digest('hex'),
                  actorId: admin.id,
                },
                select: { id: true },
              });
              return { id: job.id, archivoPath };
            },
            async aplicarJob(id) {
              const { count } = await bd.importJob.updateMany({
                where: { id, estado: 'VISTA_PREVIA' },
                data: { estado: 'APLICANDO' },
              });
              expect(count).toBe(1);
              await bd.auditLog.create({
                data: {
                  actorId: admin.id,
                  ip: '127.0.0.1',
                  accion: 'importacion.aprobada',
                  entidad: 'ImportJob',
                  entidadId: id,
                },
              });
              await aplicar(bd, id, op);
            },
            async job(id) {
              const j = await bd.importJob.findUniqueOrThrow({
                where: { id },
                select: { estado: true, preview: true, errores: true, resultado: true },
              });
              return { ...j, preview: j.preview as VistaPreviaImportacion | null };
            },
          });
          throw new Deshacer();
        },
        { timeout: 120_000 },
      ),
    ).rejects.toBeInstanceOf(Deshacer);
  }

  /** Dos productos del seed con código, con su stock actual. */
  async function dosProductos(bd: ClientePrisma) {
    return bd.product.findMany({
      where: { codigo: { not: null }, estado: { not: 'NO_APLICA' } },
      select: { id: true, codigo: true, referencia: true, stock: true, estado: true },
      orderBy: { id: 'asc' },
      take: 2,
    });
  }

  it('stock: vista previa, aplicar, movimientos, auditoría y archivo borrado', async () => {
    await enTransaccion(async ({ bd, adminId, subir, aplicarJob, job }) => {
      const [a, b] = await dosProductos(bd);
      const archivo = await excel(PLANTILLA_STOCK, [
        [a!.codigo, a!.referencia, (a!.stock ?? 0) + 5, 'DISPONIBLE', null, 'Llegó contenedor'],
        [b!.codigo, b!.referencia, b!.stock, b!.estado, null, null],
      ]);
      const { id, archivoPath } = await subir(archivo, { tipo: 'STOCK' });

      await analizar(bd, id, op);
      const vista = await job(id);
      expect(vista.estado).toBe('VISTA_PREVIA');
      expect(vista.errores).toBeNull();
      expect(vista.preview?.resumen).toMatchObject({ filas: 2, modificados: 1, nuevos: 0 });
      expect(vista.preview?.cambios).toHaveLength(1);
      expect(vista.preview?.huella).toMatch(/^[0-9a-f]{64}$/);

      await aplicarJob(id);
      const fin = await job(id);
      expect(fin.estado).toBe('COMPLETADA');
      expect(fin.resultado).toMatchObject({ modificados: 1, movimientos: 1 });

      const producto = await bd.product.findUniqueOrThrow({
        where: { id: a!.id },
        select: { stock: true, estado: true, notaStock: true },
      });
      expect(producto).toEqual({
        stock: (a!.stock ?? 0) + 5,
        estado: 'DISPONIBLE',
        notaStock: 'Llegó contenedor',
      });
      const movimientos = await bd.stockMovement.findMany({
        where: { importJobId: id },
        select: { productId: true, delta: true, actorId: true },
      });
      expect(movimientos).toEqual([{ productId: a!.id, delta: 5, actorId: adminId }]);
      // Todo a nombre de quien aprobó, con su IP.
      const auditoria = await bd.auditLog.findMany({
        where: { actorId: adminId },
        select: { accion: true, entidadId: true, ip: true },
        orderBy: { accion: 'asc' },
      });
      expect(auditoria).toEqual([
        { accion: 'importacion.aplicada', entidadId: id, ip: '127.0.0.1' },
        { accion: 'importacion.aprobada', entidadId: id, ip: '127.0.0.1' },
        { accion: 'producto.inventario', entidadId: a!.id, ip: '127.0.0.1' },
      ]);
      const aplicada = await bd.auditLog.findFirstOrThrow({
        where: { accion: 'importacion.aplicada', entidadId: id },
        select: { antes: true, despues: true },
      });
      expect(aplicada).toMatchObject({
        antes: { estado: 'APLICANDO' },
        despues: { estado: 'COMPLETADA', tipo: 'STOCK', modificados: 1 },
      });
      expect(await readdir(dir)).not.toContain(archivoPath);
    });
  });

  it('si los datos cambian después de la vista previa, no aplica nada', async () => {
    await enTransaccion(async ({ bd, subir, aplicarJob, job }) => {
      const [a] = await dosProductos(bd);
      const archivo = await excel(PLANTILLA_STOCK, [
        [a!.codigo, a!.referencia, (a!.stock ?? 0) + 3, 'DISPONIBLE', null, null],
      ]);
      const { id } = await subir(archivo, { tipo: 'STOCK' });
      await analizar(bd, id, op);
      await bd.product.update({
        where: { id: a!.id },
        data: { stock: (a!.stock ?? 0) + 1, estado: 'DISPONIBLE' },
      });

      await aplicarJob(id);
      const fin = await job(id);
      expect(fin.estado).toBe('FALLIDA');
      expect(JSON.stringify(fin.errores)).toContain('Los datos cambiaron desde la vista previa');
      expect(await bd.stockMovement.count({ where: { importJobId: id } })).toBe(0);
      const { stock } = await bd.product.findUniqueOrThrow({
        where: { id: a!.id },
        select: { stock: true },
      });
      expect(stock).toBe((a!.stock ?? 0) + 1);
    });
  });

  it('un archivo que no es Excel falla con un mensaje fijo, se borra y queda auditado', async () => {
    await enTransaccion(async ({ bd, subir, job }) => {
      const { id, archivoPath } = await subir(Buffer.from('PK\u0003\u0004 no es un zip'), {
        tipo: 'STOCK',
      });
      await analizar(bd, id, op);
      const fin = await job(id);
      expect(fin.estado).toBe('FALLIDA');
      expect(fin.preview).toBeNull();
      expect(await readdir(dir)).not.toContain(archivoPath);
      expect(
        await bd.auditLog.findMany({
          where: { entidad: 'ImportJob', entidadId: id },
          select: { accion: true, actorId: true, antes: true, despues: true },
        }),
      ).toEqual([
        {
          accion: 'importacion.fallida',
          actorId: null,
          antes: { estado: 'VALIDANDO' },
          despues: { estado: 'FALLIDA' },
        },
      ]);
    });
  });

  it('una vista previa con errores borra el archivo: no se puede aplicar', async () => {
    await enTransaccion(async ({ bd, subir, job }) => {
      const archivo = await excel(PLANTILLA_STOCK, [['NO-EXISTE-999', 'NADA', 1, 'DISPONIBLE']]);
      const { id, archivoPath } = await subir(archivo, { tipo: 'STOCK' });
      await analizar(bd, id, op);
      const vista = await job(id);
      expect(vista.estado).toBe('VISTA_PREVIA');
      expect(vista.errores).not.toBeNull();
      expect(await readdir(dir)).not.toContain(archivoPath);
    });
  });

  it('sin una aprobación en la auditoría no aplica nada', async () => {
    await enTransaccion(async ({ bd, subir, job }) => {
      const [a] = await dosProductos(bd);
      const archivo = await excel(PLANTILLA_STOCK, [
        [a!.codigo, a!.referencia, (a!.stock ?? 0) + 2, 'DISPONIBLE', null, null],
      ]);
      const { id, archivoPath } = await subir(archivo, { tipo: 'STOCK' });
      await analizar(bd, id, op);
      // Como si alguien escribiera en la cola sin pasar por la API.
      await bd.importJob.update({ where: { id }, data: { estado: 'APLICANDO' } });
      await aplicar(bd, id, op);
      const fin = await job(id);
      expect(fin.estado).toBe('FALLIDA');
      expect(JSON.stringify(fin.errores)).toContain('no tiene una aprobación registrada');
      expect(await bd.stockMovement.count({ where: { importJobId: id } })).toBe(0);
      expect(await readdir(dir)).not.toContain(archivoPath);
    });
  });

  it('el autor es la última aprobación; si lo último es una reversión, no aplica', async () => {
    await enTransaccion(async ({ bd, adminId, subir, job }) => {
      const otro = await bd.adminUser.create({
        data: {
          email: 'importaciones-2@ejemplo.co',
          nombre: 'Otro admin',
          passwordHash: 'x',
          totpSecretEnc: new Uint8Array([1]),
          totpKeyVersion: 1,
          totpActivadoAt: new Date(),
        },
        select: { id: true },
      });
      const [a] = await dosProductos(bd);
      const archivo = () =>
        excel(PLANTILLA_STOCK, [
          [a!.codigo, a!.referencia, (a!.stock ?? 0) + 1, 'DISPONIBLE', null, null],
        ]);
      // En la prueba todo corre en una transacción (mismo now()): las fechas van explícitas.
      const hace = (minutos: number) => new Date(Date.now() - minutos * 60_000);
      const registrar = (id: string, accion: string, actorId: string, minutos: number) =>
        bd.auditLog.create({
          data: { actorId, accion, entidad: 'ImportJob', entidadId: id, createdAt: hace(minutos) },
        });

      // A aprueba, la cola falla y se revierte; B aprueba otra vez: aplica a nombre de B.
      const primera = await subir(await archivo(), { tipo: 'STOCK' });
      await analizar(bd, primera.id, op);
      await registrar(primera.id, 'importacion.aprobada', adminId, 2);
      await registrar(primera.id, 'importacion.aprobacion_revertida', adminId, 1);
      await registrar(primera.id, 'importacion.aprobada', otro.id, 0);
      await bd.importJob.update({ where: { id: primera.id }, data: { estado: 'APLICANDO' } });
      await aplicar(bd, primera.id, op);
      expect((await job(primera.id)).estado).toBe('COMPLETADA');
      expect(
        await bd.stockMovement.findMany({
          where: { importJobId: primera.id },
          select: { actorId: true },
        }),
      ).toEqual([{ actorId: otro.id }]);

      // Lo último es una reversión: no hay aprobación vigente.
      const segunda = await subir(await archivo(), { tipo: 'STOCK' });
      await analizar(bd, segunda.id, op);
      await registrar(segunda.id, 'importacion.aprobada', adminId, 2);
      await registrar(segunda.id, 'importacion.aprobacion_revertida', adminId, 1);
      await bd.importJob.update({ where: { id: segunda.id }, data: { estado: 'APLICANDO' } });
      await aplicar(bd, segunda.id, op);
      const fin = await job(segunda.id);
      expect(fin.estado).toBe('FALLIDA');
      expect(JSON.stringify(fin.errores)).toContain('no tiene una aprobación registrada');
      expect(await bd.stockMovement.count({ where: { importJobId: segunda.id } })).toBe(0);
    });
  });

  it('al arrancar, un análisis a medias queda fallido; lo demás no se toca', async () => {
    await enTransaccion(async ({ bd, subir, job }) => {
      const archivo = await excel(PLANTILLA_STOCK, []);
      const cortada = await subir(archivo, { tipo: 'STOCK' });
      await bd.importJob.update({ where: { id: cortada.id }, data: { estado: 'VALIDANDO' } });
      const aprobada = await subir(archivo, { tipo: 'STOCK' });
      await bd.importJob.update({ where: { id: aprobada.id }, data: { estado: 'APLICANDO' } });
      const pendiente = await subir(archivo, { tipo: 'STOCK' });

      expect(await recuperarInterrumpidas(bd, op)).toBe(1);
      const fin = await job(cortada.id);
      expect(fin.estado).toBe('FALLIDA');
      expect(fin.errores).toEqual([{ fila: null, mensaje: MENSAJE_INTERRUMPIDA }]);
      expect((await job(aprobada.id)).estado).toBe('APLICANDO');
      expect((await job(pendiente.id)).estado).toBe('PENDIENTE');
      const quedan = await readdir(dir);
      expect(quedan).not.toContain(cortada.archivoPath);
      expect(quedan).toContain(aprobada.archivoPath);
      expect(
        await bd.auditLog.count({
          where: { accion: 'importacion.interrumpida', entidadId: cortada.id },
        }),
      ).toBe(1);
    });
  });

  it('un job cancelado antes del análisis no se toca', async () => {
    await enTransaccion(async ({ bd, subir, job }) => {
      const archivo = await excel(PLANTILLA_STOCK, []);
      const { id } = await subir(archivo, { tipo: 'STOCK' });
      await bd.importJob.update({ where: { id }, data: { estado: 'CANCELADA' } });
      await analizar(bd, id, op);
      expect((await job(id)).estado).toBe('CANCELADA');
    });
  });

  it('clientes: crea, cambia la lista (cierra sesiones) y el reemplazo desactiva el resto', async () => {
    await enTransaccion(async ({ bd, subir, aplicarJob, job }) => {
      const listas = await bd.priceList.findMany({ select: { id: true, numero: true } });
      const lista = (n: number) => listas.find((l) => l.numero === n)!.id;
      const existente = await bd.client.findFirstOrThrow({
        where: { activo: true, priceListId: lista(1), tipoDoc: 'CC' },
        select: { id: true, documento: true, nombre: true, email: true },
        orderBy: { id: 'asc' },
      });
      await bd.clientSession.create({
        data: {
          clientId: existente.id,
          priceListId: lista(1),
          tokenHash: `prueba-${randomUUID()}`,
          expiresAt: new Date(Date.now() + 3_600_000),
          ipHash: 'x',
        },
      });
      const activosAntes = await bd.client.count({ where: { activo: true } });
      const archivo = await excel(PLANTILLA_CLIENTES, [
        [
          'PERSONA NATURAL',
          'CC',
          existente.documento,
          null,
          existente.nombre,
          'otro@example.com',
          2,
        ],
        ['PERSONA NATURAL', 'CC', '8880000001', null, 'PERSONA NUEVA', 'nueva@example.com', 1],
      ]);
      const { id } = await subir(archivo, { tipo: 'CLIENTES', modo: 'REEMPLAZO' });

      await analizar(bd, id, op);
      const vista = await job(id);
      expect(vista.errores).toBeNull();
      expect(vista.preview?.resumen).toMatchObject({
        filas: 2,
        nuevos: 1,
        modificados: 1,
        quitados: activosAntes - 1,
        correosCambiados: 1,
      });
      // La vista previa no lleva correos ni documentos completos.
      const texto = JSON.stringify(vista.preview);
      expect(texto).not.toContain(existente.email);
      expect(texto).not.toContain('otro@example.com');
      expect(texto).not.toContain('nueva@example.com');
      expect(texto).not.toContain('8880000001');

      await aplicarJob(id);
      expect((await job(id)).estado).toBe('COMPLETADA');
      const nuevo = await bd.client.findFirstOrThrow({
        where: { tipoDoc: 'CC', documento: '8880000001' },
        select: { origen: true, priceListId: true, dv: true, esPrueba: true },
      });
      expect(nuevo).toEqual({
        origen: 'IMPORTACION',
        priceListId: lista(1),
        dv: null,
        esPrueba: false,
      });
      const cambiado = await bd.client.findUniqueOrThrow({
        where: { id: existente.id },
        select: { priceListId: true, activo: true },
      });
      expect(cambiado).toEqual({ priceListId: lista(2), activo: true });
      expect(
        await bd.clientSession.count({ where: { clientId: existente.id, revokedAt: null } }),
      ).toBe(0);
      expect(await bd.client.count({ where: { activo: true } })).toBe(2);
      // La auditoría no guarda nombres, correos ni documentos.
      const auditoria = await bd.auditLog.findMany({
        where: { entidad: 'Client', entidadId: existente.id },
        select: { antes: true, despues: true },
      });
      expect(JSON.stringify(auditoria)).not.toContain(existente.email);
      expect(JSON.stringify(auditoria)).not.toContain('otro@example.com');
      // Sí queda que el correo cambió.
      expect(auditoria).toEqual([
        {
          antes: { priceListId: lista(1), correoCambiado: false },
          despues: { priceListId: lista(2), correoCambiado: true },
        },
      ]);
    });
  });

  it('lista: cambia un precio, agrega otro y el reemplazo quita los que no están', async () => {
    await enTransaccion(async ({ bd, subir, aplicarJob, job }) => {
      const lista = await bd.priceList.findFirstOrThrow({
        where: { numero: 1 },
        select: { id: true },
      });
      const precios = await bd.priceListItem.findMany({
        where: { priceListId: lista.id, productId: { not: null } },
        select: {
          id: true,
          precio: true,
          producto: { select: { codigo: true, referencia: true } },
        },
        orderBy: { id: 'asc' },
        take: 1,
      });
      const [precio] = precios;
      const archivo = await excel(PLANTILLA_LISTA, [
        ['SECCIÓN DE PRUEBA'],
        [
          'PRUEBA',
          precio!.producto!.codigo,
          precio!.producto!.referencia,
          'DESCRIPCIÓN',
          precio!.precio + 1000,
        ],
      ]);
      const { id } = await subir(archivo, {
        tipo: 'LISTA',
        modo: 'REEMPLAZO',
        priceListId: lista.id,
      });
      const total = await bd.priceListItem.count({ where: { priceListId: lista.id } });

      await analizar(bd, id, op);
      const vista = await job(id);
      expect(vista.errores).toBeNull();
      expect(vista.preview?.resumen).toMatchObject({ modificados: 1, quitados: total - 1 });

      await aplicarJob(id);
      expect((await job(id)).estado).toBe('COMPLETADA');
      expect(
        await bd.priceListItem.findMany({
          where: { priceListId: lista.id },
          select: { id: true, precio: true },
        }),
      ).toEqual([{ id: precio!.id, precio: precio!.precio + 1000 }]);
      expect(
        await bd.auditLog.count({ where: { accion: 'precio.quitado' } }),
      ).toBeGreaterThanOrEqual(total - 1);
    });
  });

  // El lector admite hasta 5.000 filas en la hoja, con el encabezado.
  it('hoja de 5.000 filas (4.999 clientes nuevos): analiza y aplica en poco tiempo', async () => {
    await enTransaccion(async ({ bd, subir, aplicarJob, job }) => {
      const filas = Array.from({ length: 4_999 }, (_, i) => [
        'PERSONA NATURAL',
        'CC',
        String(7_770_000_000 + i),
        null,
        `PERSONA ${i}`,
        `persona.${i}@example.com`,
        1 + (i % 2),
      ]);
      const { id } = await subir(await excel(PLANTILLA_CLIENTES, filas), { tipo: 'CLIENTES' });
      const inicio = performance.now();
      await analizar(bd, id, op);
      const vista = await job(id);
      expect(vista.errores).toBeNull();
      expect(vista.preview?.resumen).toMatchObject({ filas: 4_999, nuevos: 4_999 });
      await aplicarJob(id);
      expect((await job(id)).estado).toBe('COMPLETADA');
      expect(await bd.client.count({ where: { origen: 'IMPORTACION' } })).toBeGreaterThanOrEqual(
        4_999,
      );
      expect(
        await bd.auditLog.count({ where: { accion: 'cliente.creado' } }),
      ).toBeGreaterThanOrEqual(4_999);
      expect(performance.now() - inicio).toBeLessThan(60_000);
    });
  }, 120_000);

  it('limpiar vence la vista previa vieja, marca las atascadas y borra los huérfanos', async () => {
    await enTransaccion(async ({ bd, subir, job }) => {
      const archivo = await excel(PLANTILLA_STOCK, []);
      const vieja = await subir(archivo, { tipo: 'STOCK' });
      await bd.importJob.update({ where: { id: vieja.id }, data: { estado: 'VISTA_PREVIA' } });
      const atascada = await subir(archivo, { tipo: 'STOCK' });
      const huerfano = `${randomUUID()}.xlsx`;
      await writeFile(join(dir, huerfano), archivo);
      const haceDosHoras = new Date(Date.now() - 2 * 3_600_000);
      await utimes(join(dir, huerfano), haceDosHoras, haceDosHoras);

      const r = await limpiar(bd, op, new Date(Date.now() + 25 * 3_600_000));
      expect(r).toMatchObject({ vencidas: 1, interrumpidas: 1 });
      expect((await job(vieja.id)).estado).toBe('CANCELADA');
      expect((await job(atascada.id)).estado).toBe('FALLIDA');
      const quedan = await readdir(dir);
      expect(quedan).not.toContain(huerfano);
      expect(quedan).not.toContain(vieja.archivoPath);
    });
  });
});
