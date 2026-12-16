/**
 * Escribe un plan en la BD, dentro de la transacción de `aplicar` (con las filas ya bloqueadas).
 * En lotes y con pocas sentencias: 5.000 filas una por una alargarían la transacción y sus
 * bloqueos. Cada cambio queda en la auditoría con la lista permitida (sin datos personales).
 */
import { Prisma } from '@interoffice/db';
import { cambiosAuditables, type EntidadAuditable } from '@interoffice/db/auditoria';
import type { Consultas } from './bd.js';
import type { OperacionCliente } from './planes/clientes.js';
import type { OperacionLista } from './planes/lista.js';
import type { OperacionStock } from './planes/stock.js';

/** Filas por sentencia (PostgreSQL acepta hasta 65 535 parámetros; ~8 por fila). */
export const LOTE = 1000;

/** Motivo de los movimientos de stock de una importación. */
export const MOTIVO_IMPORTACION = 'importación de stock';

/** Quien aprobó la aplicación: los cambios de datos (y sus movimientos de stock) siempre lo llevan. */
export interface Autor {
  actorId: string;
  ip: string | null;
  importacionId: string;
}

/** Un cambio de estado que decide el sistema (fallas, vencimientos): solo se audita, sin actor. */
export interface AutorSistema {
  actorId: null;
  ip: null;
  importacionId: string;
}

interface Cambio {
  accion: string;
  entidad: EntidadAuditable;
  entidadId: string;
  antes: Record<string, unknown> | null;
  despues: Record<string, unknown> | null;
}

function* lotes<T>(lista: readonly T[]): Generator<T[]> {
  for (let desde = 0; desde < lista.length; desde += LOTE) yield lista.slice(desde, desde + LOTE);
}

export async function auditar(
  bd: Consultas,
  autor: Autor | AutorSistema,
  cambios: readonly Cambio[],
) {
  for (const lote of lotes(cambios)) {
    await bd.auditLog.createMany({
      data: lote.map((c) => {
        const { antes, despues } = cambiosAuditables(c.entidad, c.antes, c.despues);
        return {
          actorId: autor.actorId,
          ip: autor.ip,
          accion: c.accion,
          entidad: c.entidad,
          entidadId: c.entidadId,
          ...(antes ? { antes } : {}),
          ...(despues ? { despues } : {}),
        };
      }),
    });
  }
}

/** UPDATE de muchas filas con una sola sentencia: los valores van como un JSON. */
async function actualizarEnLote(
  bd: Consultas,
  tabla: 'Client' | 'Product' | 'PriceListItem',
  columnas: Readonly<Record<string, string>>,
  filas: readonly Record<string, unknown>[],
) {
  const definicion = Object.entries({ id: 'uuid', ...columnas })
    .map(([c, tipo]) => `"${c}" ${tipo}`)
    .join(', ');
  const asignaciones = Object.keys(columnas)
    .map((c) => `"${c}" = u."${c}"`)
    .concat('"updatedAt" = now()')
    .join(', ');
  for (const lote of lotes(filas)) {
    // Las tablas, columnas y tipos son constantes de este archivo; los valores van como parámetro.
    await bd.$executeRaw`
      UPDATE ${Prisma.raw(`"${tabla}"`)} AS t SET ${Prisma.raw(asignaciones)}
      FROM jsonb_to_recordset(${JSON.stringify(lote)}::jsonb) AS u(${Prisma.raw(definicion)})
      WHERE t.id = u.id`;
  }
}

/**
 * Cierra las sesiones de los clientes, también las que esperan su código (aún sin cliente,
 * tarea 3.6), y anula sus códigos pendientes y sus enlaces para cambiar la contraseña (ADR-038):
 * el siguiente va al correo y la lista nuevos.
 */
async function cerrarSesiones(bd: Consultas, clientIds: readonly string[]) {
  let cerradas = 0;
  for (const lote of lotes(clientIds)) {
    const ahora = new Date();
    const { count } = await bd.clientSession.updateMany({
      where: {
        revokedAt: null,
        OR: [{ clientId: { in: lote } }, { otps: { some: { clientId: { in: lote } } } }],
      },
      data: { revokedAt: ahora },
    });
    await bd.otpCode.updateMany({
      where: { clientId: { in: lote }, usedAt: null },
      data: { usedAt: ahora },
    });
    await bd.clientPasswordReset.deleteMany({ where: { clientId: { in: lote } } });
    cerradas += count;
  }
  return cerradas;
}

export async function ejecutarClientes(
  bd: Consultas,
  operaciones: readonly OperacionCliente[],
  autor: Autor,
) {
  const cambios: Cambio[] = [];
  const crear = operaciones.filter((o) => o.op === 'crear');
  for (const lote of lotes(crear)) {
    const creados = await bd.client.createManyAndReturn({
      data: lote.map((o) => ({
        tipo: o.tipo,
        tipoDoc: o.tipoDoc,
        documento: o.documento,
        dv: o.dv,
        nombre: o.nombre,
        email: o.email,
        priceListId: o.priceListId,
        origen: 'IMPORTACION' as const,
      })),
      select: {
        id: true,
        tipo: true,
        tipoDoc: true,
        priceListId: true,
        activo: true,
        origen: true,
      },
    });
    for (const c of creados) {
      cambios.push({
        accion: 'cliente.creado',
        entidad: 'Client',
        entidadId: c.id,
        antes: null,
        despues: c,
      });
    }
  }

  const actualizar = operaciones.filter((o) => o.op === 'actualizar');
  await actualizarEnLote(
    bd,
    'Client',
    {
      tipo: '"TipoCliente"',
      dv: 'smallint',
      nombre: 'text',
      email: 'text',
      priceListId: 'uuid',
      activo: 'boolean',
    },
    actualizar.map((o) => ({
      id: o.id,
      tipo: o.tipo,
      dv: o.dv,
      nombre: o.nombre,
      email: o.email,
      priceListId: o.priceListId,
      activo: true,
    })),
  );
  for (const o of actualizar) {
    cambios.push({
      accion: 'cliente.editado',
      entidad: 'Client',
      entidadId: o.id,
      // Que el correo cambió, sin el correo.
      antes: { ...o.antes, correoCambiado: false },
      despues: {
        tipo: o.tipo,
        priceListId: o.priceListId,
        activo: true,
        correoCambiado: o.correoCambiado,
      },
    });
  }

  const desactivar = operaciones.filter((o) => o.op === 'desactivar');
  for (const lote of lotes(desactivar)) {
    await bd.client.updateMany({
      where: { id: { in: lote.map((o) => o.id) } },
      data: { activo: false },
    });
  }
  for (const o of desactivar) {
    cambios.push({
      accion: 'cliente.editado',
      entidad: 'Client',
      entidadId: o.id,
      antes: { ...o.antes, activo: true },
      despues: { ...o.antes, activo: false },
    });
  }

  const sesionesCerradas = await cerrarSesiones(bd, [
    ...actualizar.filter((o) => o.cierraSesiones).map((o) => o.id),
    ...desactivar.map((o) => o.id),
  ]);
  await auditar(bd, autor, cambios);
  return { sesionesCerradas };
}

export async function ejecutarStock(
  bd: Consultas,
  operaciones: readonly OperacionStock[],
  autor: Autor,
) {
  await actualizarEnLote(
    bd,
    'Product',
    { estado: '"EstadoProducto"', stock: 'integer', disponibleDesde: 'date', notaStock: 'text' },
    operaciones.map((o) => ({
      id: o.id,
      estado: o.estado,
      stock: o.stock,
      disponibleDesde: o.disponibleDesde,
      notaStock: o.notaStock,
    })),
  );
  const movimientos = operaciones.filter((o) => o.delta !== 0);
  for (const lote of lotes(movimientos)) {
    await bd.stockMovement.createMany({
      data: lote.map((o) => ({
        productId: o.id,
        delta: o.delta,
        motivo: MOTIVO_IMPORTACION,
        actorId: autor.actorId,
        importJobId: autor.importacionId,
      })),
    });
  }
  await auditar(
    bd,
    autor,
    operaciones.map((o) => ({
      accion: 'producto.inventario',
      entidad: 'Product',
      entidadId: o.id,
      antes: o.antes,
      despues: {
        estado: o.estado,
        stock: o.stock,
        disponibleDesde: o.disponibleDesde,
        notaStock: o.notaStock,
      },
    })),
  );
  return { movimientos: movimientos.length };
}

export async function ejecutarLista(
  bd: Consultas,
  listaId: string,
  operaciones: readonly OperacionLista[],
  autor: Autor,
) {
  const cambios: Cambio[] = [];
  const crear = operaciones.filter((o) => o.op === 'crear');
  for (const lote of lotes(crear)) {
    const creados = await bd.priceListItem.createManyAndReturn({
      data: lote.map((o) => ({
        priceListId: listaId,
        productId: o.productId,
        bundleId: o.bundleId,
        precio: o.precio,
      })),
      select: { id: true, priceListId: true, productId: true, bundleId: true, precio: true },
    });
    for (const c of creados) {
      cambios.push({
        accion: 'precio.creado',
        entidad: 'PriceListItem',
        entidadId: c.id,
        antes: null,
        despues: c,
      });
    }
  }

  const actualizar = operaciones.filter((o) => o.op === 'actualizar');
  await actualizarEnLote(
    bd,
    'PriceListItem',
    { precio: 'integer' },
    actualizar.map((o) => ({ id: o.id, precio: o.precio })),
  );
  const articulo = (o: OperacionLista) => ({
    priceListId: listaId,
    productId: o.productId,
    bundleId: o.bundleId,
  });
  for (const o of actualizar) {
    cambios.push({
      accion: 'precio.cambiado',
      entidad: 'PriceListItem',
      entidadId: o.id,
      antes: { ...articulo(o), precio: o.antes },
      despues: { ...articulo(o), precio: o.precio },
    });
  }

  const quitar = operaciones.filter((o) => o.op === 'quitar');
  for (const lote of lotes(quitar)) {
    await bd.priceListItem.deleteMany({ where: { id: { in: lote.map((o) => o.id) } } });
  }
  for (const o of quitar) {
    cambios.push({
      accion: 'precio.quitado',
      entidad: 'PriceListItem',
      entidadId: o.id,
      antes: { ...articulo(o), precio: o.antes },
      despues: null,
    });
  }
  await auditar(bd, autor, cambios);
  return {};
}
