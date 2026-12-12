import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Prisma } from '@interoffice/db';
import {
  COLA_ANALIZAR,
  COLA_APLICAR,
  MAX_IMPORTACIONES_POR_ADMIN,
  MAX_SUBIDAS_POR_HORA,
} from '@interoffice/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { ENTORNO_PRUEBA } from '../entorno.prueba.js';
import {
  clientePruebas,
  conApp,
  conBd,
  type ContextoE2e,
  cuerpo,
  TOPE_E2E,
} from '../pruebas/app-bd.prueba.js';
import { TIPO_XLSX } from './importaciones.controller.js';

/** Importación masiva desde la API (tarea 3.5): subir, listar, aplicar, cancelar y plantillas. */
describe.skipIf(!conBd)('Importaciones del admin contra la BD', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  const FIRMA = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
  /** La API no lee el Excel: le basta la firma ZIP. El worker lo analiza (pruebas propias). */
  const xlsx = (relleno = 'contenido') => Buffer.concat([FIRMA, Buffer.from(relleno)]);
  const XLSX = { 'content-type': TIPO_XLSX };

  async function subir(enviar: ContextoE2e['enviar'], query: string, archivo: Buffer = xlsx()) {
    return enviar('POST', `/admin-api/importaciones?${query}`, archivo, XLSX);
  }

  /** Lo que haría el worker al terminar el análisis. */
  async function aVistaPrevia(
    bd: ContextoE2e['bd'],
    id: string,
    errores: { fila: number | null; mensaje: string }[] | null = null,
  ) {
    await bd.importJob.update({
      where: { id },
      data: {
        estado: 'VISTA_PREVIA',
        preview: {
          resumen: { filas: 2, nuevos: 1, modificados: 1, sinCambios: 0, quitados: 0 },
          cambios: [],
          cambiosOmitidos: 0,
          avisos: [],
          huella: 'a'.repeat(64),
        },
        errores: errores ?? Prisma.DbNull,
      },
    });
  }

  it('guarda el archivo con nombre aleatorio, crea la importación, audita y encola', async () => {
    await conApp(prisma, async ({ enviar, bd, adminId, importacionesDir, encolados }) => {
      const archivo = xlsx('clientes');
      const subida = await subir(
        enviar,
        'tipo=CLIENTES&modo=UPSERT&nombre=clientes%20dic.xlsx',
        archivo,
      );
      expect(subida.statusCode).toBe(202);
      const { id, estado } = cuerpo<{ id: string; estado: string }>(subida);
      expect(estado).toBe('PENDIENTE');
      expect(encolados).toEqual([{ cola: COLA_ANALIZAR, datos: { importacionId: id } }]);

      const job = await bd.importJob.findUniqueOrThrow({ where: { id } });
      expect(job).toMatchObject({
        tipo: 'CLIENTES',
        modo: 'UPSERT',
        nombreOriginal: 'clientes dic.xlsx',
        actorId: adminId,
        archivoSha256: createHash('sha256').update(archivo).digest('hex'),
      });
      expect(job.archivoPath).toMatch(/^[0-9a-f-]{36}\.xlsx$/);
      expect(await readdir(importacionesDir)).toEqual([job.archivoPath]);
      expect(await readFile(join(importacionesDir, job.archivoPath))).toEqual(archivo);

      const auditoria = await bd.auditLog.findFirstOrThrow({
        where: { entidad: 'ImportJob', entidadId: id },
      });
      expect(auditoria).toMatchObject({ accion: 'importacion.subida', actorId: adminId });
      // Sin el nombre del archivo, que lo escribe quien lo arma.
      expect(JSON.stringify(auditoria.despues)).not.toContain('clientes dic');

      const lista = cuerpo<{ filas: Record<string, unknown>[]; total: number }>(
        await enviar('GET', '/admin-api/importaciones?tipo=CLIENTES'),
      );
      expect(lista.total).toBe(1);
      expect(lista.filas[0]).toMatchObject({
        id,
        estado: 'PENDIENTE',
        resumen: null,
        cantidadErrores: 0,
      });
      expect(lista.filas[0]).not.toHaveProperty('preview');
      expect(lista.filas[0]).not.toHaveProperty('archivoPath');
    });
  });

  it('valida la query, la firma del archivo, el tipo de contenido y la lista', async () => {
    await conApp(prisma, async ({ enviar, bd, importacionesDir, encolados }) => {
      const casos: [string, string][] = [
        ['tipo=PRODUCTOS&modo=UPSERT&nombre=a.xlsx', 'tipo'],
        ['tipo=STOCK&modo=REEMPLAZO&nombre=a.xlsx', 'modo'],
        ['tipo=LISTA&modo=UPSERT&nombre=a.xlsx', 'listaId'],
        [
          `tipo=CLIENTES&modo=UPSERT&nombre=a.xlsx&listaId=${'0190f5b8-0000-7000-8000-000000000000'}`,
          'listaId',
        ],
        ['tipo=CLIENTES&modo=SIMULACION&nombre=a.xlsx', 'modo'],
        ['tipo=CLIENTES&modo=UPSERT', 'nombre'],
        ['tipo=CLIENTES&modo=UPSERT&nombre=a.xlsx&extra=1', ''],
      ];
      for (const [query, campo] of casos) {
        const respuesta = await subir(enviar, query);
        expect(respuesta.statusCode, query).toBe(400);
        if (campo) {
          expect(
            cuerpo<{ detalles: { campo: string }[] }>(respuesta).detalles.map((d) => d.campo),
          ).toContain(campo);
        }
      }
      const sinLista = await subir(
        enviar,
        'tipo=LISTA&modo=UPSERT&nombre=a.xlsx&listaId=0190f5b8-0000-7000-8000-000000000000',
      );
      expect(sinLista.statusCode).toBe(404);

      const noZip = await subir(
        enviar,
        'tipo=STOCK&modo=UPSERT&nombre=a.xlsx',
        Buffer.from('a,b,c'),
      );
      expect(noZip.statusCode).toBe(400);
      expect(cuerpo(noZip)).toMatchObject({ error: 'archivo_invalido' });

      const json = await enviar(
        'POST',
        '/admin-api/importaciones?tipo=STOCK&modo=UPSERT&nombre=a',
        {
          archivo: 'x',
        },
      );
      expect(json.statusCode).toBe(415);
      // El tipo .xlsx fuera de su ruta no se lee.
      const otraRuta = await enviar('POST', '/admin-api/clientes', xlsx(), XLSX);
      expect(otraRuta.statusCode).toBe(415);

      const grande = await subir(
        enviar,
        'tipo=STOCK&modo=UPSERT&nombre=a.xlsx',
        Buffer.concat([xlsx(), Buffer.alloc(10 * 1024 * 1024)]),
      );
      expect(grande.statusCode).toBe(413);

      expect(await bd.importJob.count()).toBe(0);
      expect(await readdir(importacionesDir)).toEqual([]);
      expect(encolados).toEqual([]);
    });
  });

  it('sin sesión o sin token CSRF no lee el archivo', async () => {
    await conApp(prisma, async ({ app, enviar }) => {
      const url = '/admin-api/importaciones?tipo=STOCK&modo=UPSERT&nombre=a.xlsx';
      const sinSesion = await app.inject({
        method: 'POST',
        url,
        payload: xlsx(),
        headers: { ...XLSX, origin: ENTORNO_PRUEBA.ADMIN_ORIGEN },
      });
      expect(sinSesion.statusCode).toBe(401);
      expect(sinSesion.headers['connection']).toBe('close');
      const sinCsrf = await enviar('POST', url, xlsx(), { ...XLSX, 'x-csrf-token': 'x' });
      expect(sinCsrf.statusCode).toBe(403);
    });
  });

  it('limita las importaciones sin terminar por admin', async () => {
    await conApp(prisma, async ({ enviar, importacionesDir }) => {
      for (let i = 0; i < MAX_IMPORTACIONES_POR_ADMIN; i++) {
        expect((await subir(enviar, 'tipo=STOCK&modo=UPSERT&nombre=a.xlsx')).statusCode).toBe(202);
      }
      const otra = await subir(enviar, 'tipo=STOCK&modo=UPSERT&nombre=a.xlsx');
      expect(otra.statusCode).toBe(429);
      expect(cuerpo(otra)).toMatchObject({ error: 'demasiadas_importaciones' });
      expect(await readdir(importacionesDir)).toHaveLength(MAX_IMPORTACIONES_POR_ADMIN);
    });
  });

  it('limita las subidas por hora de cada admin, aunque estén terminadas', async () => {
    await conApp(prisma, async ({ enviar, bd, adminId, importacionesDir }) => {
      const terminada = (minutos: number) => ({
        tipo: 'STOCK' as const,
        modo: 'UPSERT' as const,
        estado: 'CANCELADA' as const,
        archivoPath: `${crypto.randomUUID()}.xlsx`,
        nombreOriginal: 'a.xlsx',
        archivoSha256: 'a'.repeat(64),
        actorId: adminId,
        createdAt: new Date(Date.now() - minutos * 60_000),
      });
      // Una de hace más de una hora no cuenta.
      await bd.importJob.createMany({
        data: [
          terminada(61),
          ...Array.from({ length: MAX_SUBIDAS_POR_HORA - 1 }, () => terminada(5)),
        ],
      });
      expect((await subir(enviar, 'tipo=STOCK&modo=UPSERT&nombre=a.xlsx')).statusCode).toBe(202);
      const otra = await subir(enviar, 'tipo=STOCK&modo=UPSERT&nombre=a.xlsx');
      expect(otra.statusCode).toBe(429);
      expect(cuerpo(otra)).toMatchObject({ error: 'demasiadas_importaciones' });
      expect(await readdir(importacionesDir)).toHaveLength(1);
    });
  });

  it('si el worker tiene tomada la lista, responde 409 sin esperar y no deja el archivo', async () => {
    await conApp(prisma, async ({ enviar, bd, importacionesDir }) => {
      const lista = await bd.priceList.findFirstOrThrow({ where: { numero: 1 } });
      // Otra conexión, como el worker al aplicar una lista (FOR UPDATE).
      const worker = clientePruebas();
      await worker
        .$transaction(
          async (otra) => {
            await otra.$queryRaw`SELECT id FROM "PriceList" WHERE id = ${lista.id}::uuid FOR UPDATE`;
            const r = await subir(
              enviar,
              `tipo=LISTA&modo=UPSERT&listaId=${lista.id}&nombre=a.xlsx`,
            );
            expect(r.statusCode).toBe(409);
            expect(cuerpo(r)).toMatchObject({ error: 'conflicto' });
          },
          { timeout: 20_000 },
        )
        .finally(() => worker.$disconnect());
      expect(await readdir(importacionesDir)).toHaveLength(0);
    });
  });

  it('una vista previa con errores no cuenta para el tope', async () => {
    await conApp(prisma, async ({ enviar, bd }) => {
      const ids: string[] = [];
      for (let i = 0; i < MAX_IMPORTACIONES_POR_ADMIN; i++) {
        const subida = await subir(enviar, 'tipo=STOCK&modo=UPSERT&nombre=a.xlsx');
        ids.push(cuerpo<{ id: string }>(subida).id);
      }
      expect((await subir(enviar, 'tipo=STOCK&modo=UPSERT&nombre=a.xlsx')).statusCode).toBe(429);
      await aVistaPrevia(bd, ids[0]!, [{ fila: 2, mensaje: 'Falta el stock.' }]);
      expect((await subir(enviar, 'tipo=STOCK&modo=UPSERT&nombre=a.xlsx')).statusCode).toBe(202);
    });
  });

  it('si la cola no responde, la subida falla con 503 y no deja el archivo', async () => {
    await conApp(prisma, async ({ enviar, bd, importacionesDir, colaCaida }) => {
      colaCaida.valor = true;
      const subida = await subir(enviar, 'tipo=STOCK&modo=UPSERT&nombre=a.xlsx');
      expect(subida.statusCode).toBe(503);
      expect(cuerpo(subida)).toMatchObject({ error: 'no_disponible' });
      expect(await bd.importJob.findFirstOrThrow()).toMatchObject({ estado: 'FALLIDA' });
      expect(await readdir(importacionesDir)).toEqual([]);
    });
  });

  it('aplica solo una vista previa sin errores, una vez, y audita quién la aprobó', async () => {
    await conApp(prisma, async (contexto) => {
      const { enviar, bd, adminId, encolados } = contexto;
      const id = (q: string) => subir(enviar, q).then((r) => cuerpo<{ id: string }>(r).id);
      const upsert = await id('tipo=STOCK&modo=UPSERT&nombre=a.xlsx');

      // Aún sin vista previa.
      const temprano = await enviar('POST', `/admin-api/importaciones/${upsert}/aplicar`);
      expect(temprano.statusCode).toBe(409);

      await aVistaPrevia(bd, upsert);
      const detalle = cuerpo(await enviar('GET', `/admin-api/importaciones/${upsert}`));
      expect(detalle).toMatchObject({
        estado: 'VISTA_PREVIA',
        errores: null,
        preview: { resumen: { filas: 2 } },
      });

      const aplicada = await enviar('POST', `/admin-api/importaciones/${upsert}/aplicar`);
      expect(aplicada.statusCode).toBe(202);
      expect(cuerpo(aplicada)).toEqual({ id: upsert, estado: 'APLICANDO' });
      // La cola solo lleva el id: el worker toma de la auditoría quién aprobó.
      expect(encolados.at(-1)).toEqual({ cola: COLA_APLICAR, datos: { importacionId: upsert } });
      expect(
        await bd.auditLog.findFirstOrThrow({
          where: { entidadId: upsert, accion: 'importacion.aprobada' },
          select: { actorId: true, ip: true, antes: true, despues: true },
        }),
      ).toMatchObject({
        actorId: adminId,
        ip: '127.0.0.1',
        antes: { estado: 'VISTA_PREVIA' },
        despues: { estado: 'APLICANDO' },
      });
      const otraVez = await enviar('POST', `/admin-api/importaciones/${upsert}/aplicar`);
      expect(otraVez.statusCode).toBe(409);

      const conErrores = await id('tipo=CLIENTES&modo=UPSERT&nombre=b.xlsx');
      await aVistaPrevia(bd, conErrores, [{ fila: 3, mensaje: 'Correo inválido.' }]);
      const rechazada = await enviar('POST', `/admin-api/importaciones/${conErrores}/aplicar`);
      expect(rechazada.statusCode).toBe(409);
      expect(cuerpo(rechazada)).toMatchObject({ error: 'importacion_con_errores' });
      const lista = cuerpo<{ filas: Record<string, unknown>[] }>(
        await enviar('GET', '/admin-api/importaciones?estado=VISTA_PREVIA'),
      );
      expect(lista.filas).toHaveLength(1);
      expect(lista.filas[0]).toMatchObject({
        id: conErrores,
        cantidadErrores: 1,
        resumen: { filas: 2 },
      });
      await enviar('POST', `/admin-api/importaciones/${conErrores}/cancelar`);
    });
  });

  it('aplicar clientes, una lista o un reemplazo pide reautenticación; el stock no', async () => {
    await conApp(prisma, async ({ enviar, bd, reautenticar }) => {
      const lista = await bd.priceList.findFirstOrThrow({ where: { numero: 1 } });
      const pendientes: string[] = [];
      for (const q of [
        'tipo=CLIENTES&modo=REEMPLAZO&nombre=a.xlsx',
        'tipo=CLIENTES&modo=UPSERT&nombre=b.xlsx',
        `tipo=LISTA&modo=UPSERT&listaId=${lista.id}&nombre=c.xlsx`,
      ]) {
        const id = cuerpo<{ id: string }>(await subir(enviar, q)).id;
        await aVistaPrevia(bd, id);
        const sinReauth = await enviar('POST', `/admin-api/importaciones/${id}/aplicar`);
        expect(sinReauth.statusCode).toBe(403);
        expect(cuerpo(sinReauth)).toMatchObject({ error: 'reautenticacion_requerida' });
        expect(await bd.importJob.findUniqueOrThrow({ where: { id } })).toMatchObject({
          estado: 'VISTA_PREVIA',
        });
        pendientes.push(id);
      }
      await reautenticar();
      for (const id of pendientes) {
        expect((await enviar('POST', `/admin-api/importaciones/${id}/aplicar`)).statusCode).toBe(
          202,
        );
      }
    });
  });

  it('una vista previa vencida no se aplica; si la cola falla, vuelve a la vista previa', async () => {
    await conApp(prisma, async ({ enviar, bd, colaCaida }) => {
      const id = cuerpo<{ id: string }>(
        await subir(enviar, 'tipo=STOCK&modo=UPSERT&nombre=a.xlsx'),
      ).id;
      await aVistaPrevia(bd, id);
      const { updatedAt } = await bd.importJob.findUniqueOrThrow({ where: { id } });
      colaCaida.valor = true;
      const caida = await enviar('POST', `/admin-api/importaciones/${id}/aplicar`);
      expect(caida.statusCode).toBe(503);
      // Vuelve con su fecha: la vigencia no se alarga.
      expect(await bd.importJob.findUniqueOrThrow({ where: { id } })).toMatchObject({
        estado: 'VISTA_PREVIA',
        updatedAt,
      });
      const acciones = await bd.auditLog.findMany({
        where: { entidadId: id, accion: { startsWith: 'importacion.aprob' } },
        select: { accion: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      expect(acciones.map((a) => a.accion)).toEqual([
        'importacion.aprobada',
        'importacion.aprobacion_revertida',
      ]);
      colaCaida.valor = false;
      await bd.$executeRaw`UPDATE "ImportJob" SET "updatedAt" = now() - interval '25 hours' WHERE id = ${id}::uuid`;
      const vencida = await enviar('POST', `/admin-api/importaciones/${id}/aplicar`);
      expect(vencida.statusCode).toBe(409);
      expect(cuerpo(vencida)).toMatchObject({ error: 'vista_previa_vencida' });
    });
  });

  it('cancela antes de aplicar, borra el archivo y audita', async () => {
    await conApp(prisma, async ({ enviar, bd, importacionesDir }) => {
      const id = cuerpo<{ id: string }>(
        await subir(enviar, 'tipo=STOCK&modo=UPSERT&nombre=a.xlsx'),
      ).id;
      const cancelada = await enviar('POST', `/admin-api/importaciones/${id}/cancelar`);
      expect(cancelada.statusCode).toBe(204);
      expect(await readdir(importacionesDir)).toEqual([]);
      expect(await bd.importJob.findUniqueOrThrow({ where: { id } })).toMatchObject({
        estado: 'CANCELADA',
      });
      expect(
        await bd.auditLog.count({ where: { entidadId: id, accion: 'importacion.cancelada' } }),
      ).toBe(1);
      const otraVez = await enviar('POST', `/admin-api/importaciones/${id}/cancelar`);
      expect(otraVez.statusCode).toBe(409);
      const noExiste = await enviar(
        'POST',
        '/admin-api/importaciones/0190f5b8-0000-7000-8000-000000000000/cancelar',
      );
      expect(noExiste.statusCode).toBe(404);
    });
  });

  it('descarga las plantillas como .xlsx', async () => {
    await conApp(prisma, async ({ enviar }) => {
      for (const tipo of ['clientes', 'stock', 'lista']) {
        const respuesta = await enviar('GET', `/admin-api/importaciones/plantillas/${tipo}`);
        expect(respuesta.statusCode, tipo).toBe(200);
        expect(respuesta.headers['content-type']).toBe(TIPO_XLSX);
        expect(respuesta.headers['content-disposition']).toMatch(
          /^attachment; filename="plantilla-[a-z-]+\.xlsx"$/,
        );
        expect(respuesta.rawPayload.subarray(0, 4)).toEqual(FIRMA);
      }
      expect(
        (await enviar('GET', '/admin-api/importaciones/plantillas/productos')).statusCode,
      ).toBe(400);
    });
  });
});
