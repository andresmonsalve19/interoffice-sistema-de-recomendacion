import { afterAll, describe, expect, it } from 'vitest';
import {
  clientePruebas,
  conApp,
  conBd,
  cuerpo,
  productoEnBd,
  TOPE_E2E,
} from '../pruebas/app-bd.prueba.js';

/** Listas, precios y paquetes de punta a punta (tarea 3.4). */
describe.skipIf(!conBd)('Listas, precios y paquetes contra la BD', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  interface Fila {
    id: string;
    [campo: string]: unknown;
  }

  const NO_EXISTE = '0190f5b8-0000-7000-8000-000000000000';

  describe('listas', () => {
    it('crea una lista que exige OTP y no es la de defecto, la edita y la borra con reautenticación', async () => {
      await conApp(prisma, async ({ enviar, reautenticar, bd }) => {
        const creada = await enviar('POST', '/admin-api/listas', {
          numero: 901,
          nombre: ' Distribuidores  E2E ',
          vigencia: 'ENERO 2027',
        });
        expect(creada.statusCode).toBe(201);
        const lista = cuerpo<Fila>(creada);
        expect(lista).toMatchObject({
          numero: 901,
          nombre: 'Distribuidores E2E',
          descripcion: null,
          esDefault: false,
          requiereOtp: true,
        });
        const repetida = await enviar('POST', '/admin-api/listas', {
          numero: 901,
          nombre: 'Otra',
        });
        expect(repetida.statusCode).toBe(409);
        // Sin número, el siguiente al mayor (el panel las crea así).
        const automatica = await enviar('POST', '/admin-api/listas', { nombre: 'Mayoristas E2E' });
        expect(automatica.statusCode).toBe(201);
        expect(cuerpo(automatica)).toMatchObject({ numero: 902, esDefault: false });
        for (const datos of [
          { numero: 1000, nombre: 'X' },
          { numero: 0, nombre: 'X' },
          { numero: 903, nombre: 'X', esDefault: true },
          { numero: 903, nombre: 'X', requiereOtp: false },
        ]) {
          expect((await enviar('POST', '/admin-api/listas', datos)).statusCode).toBe(400);
        }

        const editada = await enviar('PATCH', `/admin-api/listas/${lista.id}`, {
          vigencia: null,
          descripcion: 'Para distribuidores',
        });
        expect(cuerpo(editada)).toMatchObject({
          vigencia: null,
          descripcion: 'Para distribuidores',
        });
        expect(
          (await enviar('PATCH', `/admin-api/listas/${lista.id}`, { numero: 5 })).statusCode,
        ).toBe(400);

        const todas = cuerpo<{ filas: Fila[] }>(await enviar('GET', '/admin-api/listas'));
        expect(todas.filas.find((f) => f.id === lista.id)).toMatchObject({
          precios: 0,
          clientes: 0,
        });

        const sinReauth = await enviar('DELETE', `/admin-api/listas/${lista.id}`);
        expect(sinReauth.statusCode).toBe(403);
        await reautenticar();
        expect((await enviar('DELETE', `/admin-api/listas/${lista.id}`)).statusCode).toBe(204);
        expect(await bd.priceList.findUnique({ where: { id: lista.id } })).toBeNull();
      });
    });

    it('no borra la de defecto ni una con clientes o importaciones; borra sus precios y sesiones viejas', async () => {
      await conApp(prisma, async ({ enviar, reautenticar, bd, adminId }) => {
        await reautenticar();
        const porDefecto =
          (await bd.priceList.findFirst({ where: { esDefault: true }, select: { id: true } })) ??
          (await bd.priceList.create({
            data: { numero: 9100, nombre: 'Defecto E2E', esDefault: true, requiereOtp: false },
            select: { id: true },
          }));
        const deDefecto = await enviar('DELETE', `/admin-api/listas/${porDefecto.id}`);
        expect(deDefecto.statusCode).toBe(409);
        expect(cuerpo(deDefecto)).toMatchObject({ error: 'lista_por_defecto' });
        const base = await bd.priceList.findFirst({
          where: { numero: { lte: 2 }, esDefault: false },
          select: { id: true },
        });
        if (base) {
          const deBase = await enviar('DELETE', `/admin-api/listas/${base.id}`);
          expect(deBase.statusCode).toBe(409);
          expect(cuerpo(deBase)).toMatchObject({ error: 'lista_base' });
        }

        const lista = await bd.priceList.create({
          data: { numero: 9003, nombre: 'Con clientes E2E' },
          select: { id: true },
        });
        const cliente = await bd.client.create({
          data: {
            tipo: 'EMPRESA',
            tipoDoc: 'NIT',
            documento: '900000001',
            dv: 0,
            nombre: 'Cliente E2E',
            email: 'cliente-e2e@ejemplo.co',
            priceListId: lista.id,
            origen: 'ADMIN',
          },
          select: { id: true },
        });
        const conClientes = await enviar('DELETE', `/admin-api/listas/${lista.id}`);
        expect(conClientes.statusCode).toBe(409);
        expect(cuerpo(conClientes)).toMatchObject({ error: 'en_uso' });

        // Reasignado: queda una sesión vieja (revocada) atada a la lista, y un precio.
        await bd.clientSession.create({
          data: {
            clientId: cliente.id,
            priceListId: lista.id,
            tokenHash: 'e2e'.padEnd(64, '0'),
            expiresAt: new Date(Date.now() + 60_000),
            revokedAt: new Date(),
            ipHash: 'x',
          },
        });
        await bd.client.update({ where: { id: cliente.id }, data: { priceListId: porDefecto.id } });
        const producto = await productoEnBd(bd, { codigo: 'E2E-L1', referencia: 'PARTE E2E' });
        await enviar('PUT', `/admin-api/listas/${lista.id}/productos/${producto.id}`, {
          precio: 1000,
        });

        const item = await bd.priceListItem.findFirstOrThrow({
          where: { priceListId: lista.id },
          select: { id: true },
        });

        expect((await enviar('DELETE', `/admin-api/listas/${lista.id}`)).statusCode).toBe(204);
        expect(await bd.clientSession.count({ where: { priceListId: lista.id } })).toBe(0);
        expect(await bd.priceListItem.count({ where: { priceListId: lista.id } })).toBe(0);
        // El precio que se llevó queda en la auditoría, como si se hubiera quitado a mano.
        expect(
          await bd.auditLog.findFirst({
            where: { entidadId: item.id, accion: 'precio.quitado' },
            select: { antes: true },
          }),
        ).toEqual({
          antes: { priceListId: lista.id, productId: producto.id, bundleId: null, precio: 1000 },
        });

        const importada = await bd.priceList.create({
          data: { numero: 9006, nombre: 'Importada E2E' },
          select: { id: true },
        });
        await bd.importJob.create({
          data: {
            tipo: 'LISTA',
            priceListId: importada.id,
            archivoPath: 'importaciones/e2e.xlsx',
            nombreOriginal: 'lista.xlsx',
            archivoSha256: '0'.repeat(64),
            modo: 'SIMULACION',
            actorId: adminId,
          },
        });
        const conImportaciones = await enviar('DELETE', `/admin-api/listas/${importada.id}`);
        expect(conImportaciones.statusCode).toBe(409);
        expect(cuerpo(conImportaciones)).toMatchObject({ error: 'en_uso' });
      });
    });
  });

  describe('precios', () => {
    it('fija, cambia, lista y quita el precio de un producto, con auditoría', async () => {
      await conApp(prisma, async ({ enviar, bd }) => {
        const lista = await bd.priceList.create({
          data: { numero: 9004, nombre: 'Precios E2E' },
          select: { id: true },
        });
        const producto = await productoEnBd(bd, { codigo: 'E2E-P1', referencia: 'RUEDA E2E' });
        const url = `/admin-api/listas/${lista.id}/productos/${producto.id}`;

        const creado = await enviar('PUT', url, { precio: 125000 });
        expect(creado.statusCode).toBe(200);
        const item = cuerpo<Fila>(creado);
        expect(item).toMatchObject({ precio: 125000, productId: producto.id, bundleId: null });
        const cambiado = await enviar('PUT', url, { precio: 130000 });
        expect(cuerpo(cambiado)).toMatchObject({ id: item.id, precio: 130000 });

        for (const precio of [0, -5, 1.5, '125000', 2_000_000_000]) {
          expect((await enviar('PUT', url, { precio })).statusCode, String(precio)).toBe(400);
        }
        expect(
          (
            await enviar('PUT', `/admin-api/listas/${lista.id}/productos/${NO_EXISTE}`, {
              precio: 1,
            })
          ).statusCode,
        ).toBe(404);
        expect(
          (
            await enviar('PUT', `/admin-api/listas/${NO_EXISTE}/productos/${producto.id}`, {
              precio: 1,
            })
          ).statusCode,
        ).toBe(404);

        const precios = cuerpo<{ filas: Fila[]; total: number }>(
          await enviar('GET', `/admin-api/listas/${lista.id}/precios?q=rueda&de=producto`),
        );
        expect(precios.total).toBe(1);
        expect(precios.filas[0]).toMatchObject({
          precio: 130000,
          producto: { id: producto.id, codigo: 'E2E-P1' },
          paquete: null,
        });

        expect((await enviar('DELETE', url)).statusCode).toBe(204);
        expect((await enviar('DELETE', url)).statusCode).toBe(404);
        const auditoria = await bd.auditLog.findMany({
          where: { entidadId: item.id },
          orderBy: { id: 'asc' },
          select: { accion: true, antes: true, despues: true },
        });
        expect(auditoria).toEqual([
          {
            accion: 'precio.creado',
            antes: null,
            despues: {
              priceListId: lista.id,
              productId: producto.id,
              bundleId: null,
              precio: 125000,
            },
          },
          { accion: 'precio.cambiado', antes: { precio: 125000 }, despues: { precio: 130000 } },
          {
            accion: 'precio.quitado',
            antes: {
              priceListId: lista.id,
              productId: producto.id,
              bundleId: null,
              precio: 130000,
            },
            despues: null,
          },
        ]);
      });
    });
  });

  describe('paquetes', () => {
    it('crea con la clave de los códigos, fija su precio, cambia sus productos y lo borra', async () => {
      await conApp(prisma, async ({ enviar, bd, reautenticar }) => {
        const espalda = await productoEnBd(bd, { codigo: 'E2E-ESP', referencia: 'E-NOVA E2E' });
        const asiento = await productoEnBd(bd, { codigo: 'E2E-ASI', referencia: 'A-NOVA E2E' });
        const brazo = await productoEnBd(bd, { codigo: 'E2E-BRA', referencia: 'BRAZO E2E' });

        const creado = await enviar('POST', '/admin-api/paquetes', {
          nombre: 'E-NOVA + A-NOVA E2E',
          productos: [espalda.id, asiento.id],
        });
        expect(creado.statusCode).toBe(201);
        const paquete = cuerpo<Fila & { productos: Fila[] }>(creado);
        expect(paquete.clave).toBe('PAQ:E2E-ASI+E2E-ESP');
        expect(paquete.productos.map((p) => p.id)).toEqual([espalda.id, asiento.id]);

        const mismo = await enviar('POST', '/admin-api/paquetes', {
          nombre: 'Otro nombre',
          productos: [asiento.id, espalda.id],
        });
        expect(mismo.statusCode).toBe(409);

        const lista = await bd.priceList.create({
          data: { numero: 9005, nombre: 'Paquetes E2E' },
          select: { id: true },
        });
        const precio = await enviar('PUT', `/admin-api/listas/${lista.id}/paquetes/${paquete.id}`, {
          precio: 350000,
        });
        expect(cuerpo(precio)).toMatchObject({
          bundleId: paquete.id,
          productId: null,
          precio: 350000,
        });

        // Solo otro orden: los mismos productos, el precio sigue.
        const reordenado = await enviar('PATCH', `/admin-api/paquetes/${paquete.id}`, {
          productos: [asiento.id, espalda.id],
        });
        expect(cuerpo(reordenado)).toMatchObject({
          clave: 'PAQ:E2E-ASI+E2E-ESP',
          preciosQuitados: 0,
          precios: [{ priceListId: lista.id, precio: 350000 }],
        });

        // Otros productos: el precio era de otra composición y se quita (context/12 B25).
        const editado = await enviar('PATCH', `/admin-api/paquetes/${paquete.id}`, {
          productos: [espalda.id, asiento.id, brazo.id],
        });
        expect(editado.statusCode).toBe(200);
        expect(cuerpo(editado)).toMatchObject({
          clave: 'PAQ:E2E-ASI+E2E-BRA+E2E-ESP',
          preciosQuitados: 1,
          precios: [],
        });
        expect(
          await bd.auditLog.count({
            where: { accion: 'precio.quitado', antes: { path: ['bundleId'], equals: paquete.id } },
          }),
        ).toBe(1);
        const ultima = await bd.auditLog.findFirst({
          where: { entidadId: paquete.id },
          orderBy: { id: 'desc' },
          select: { accion: true, antes: true, despues: true },
        });
        expect(ultima).toEqual({
          accion: 'paquete.editado',
          antes: { clave: 'PAQ:E2E-ASI+E2E-ESP', productos: `${asiento.id},${espalda.id}` },
          despues: {
            clave: 'PAQ:E2E-ASI+E2E-BRA+E2E-ESP',
            productos: `${espalda.id},${asiento.id},${brazo.id}`,
          },
        });

        const lista2 = cuerpo<{ filas: Fila[]; total: number }>(
          await enviar('GET', '/admin-api/paquetes?q=a-nova%20e2e'),
        );
        expect(lista2.total).toBe(1);

        await enviar('PUT', `/admin-api/listas/${lista.id}/paquetes/${paquete.id}`, {
          precio: 420000,
        });
        // Borrarlo se lleva sus precios en todas las listas: pide reautenticación.
        expect((await enviar('DELETE', `/admin-api/paquetes/${paquete.id}`)).statusCode).toBe(403);
        await reautenticar();
        expect((await enviar('DELETE', `/admin-api/paquetes/${paquete.id}`)).statusCode).toBe(204);
        expect(await bd.priceListItem.count({ where: { bundleId: paquete.id } })).toBe(0);
        expect(
          await bd.auditLog.count({
            where: { accion: 'precio.quitado', antes: { path: ['bundleId'], equals: paquete.id } },
          }),
        ).toBe(2);
        expect(await bd.product.count({ where: { id: { in: [espalda.id, asiento.id] } } })).toBe(2);
      });
    });

    it('rechaza productos sin código, inexistentes, repetidos o uno solo', async () => {
      await conApp(prisma, async ({ enviar, bd }) => {
        const conCodigo = await productoEnBd(bd, {
          codigo: 'E2E-C1',
          referencia: 'CON CODIGO E2E',
        });
        const sinCodigo = await productoEnBd(bd, { codigo: null, referencia: 'SIN CODIGO E2E' });
        // Mismo código, otra referencia (como 600-0110-000010, context/12 A2 y B26).
        const repetido = await productoEnBd(bd, { codigo: 'E2E-DUP', referencia: 'DUP A E2E' });
        await productoEnBd(bd, { codigo: 'E2E-DUP', referencia: 'DUP B E2E' });
        const casos: [string, string[]][] = [
          ['sin código', [conCodigo.id, sinCodigo.id]],
          ['código repetido en el catálogo', [conCodigo.id, repetido.id]],
          ['inexistente', [conCodigo.id, NO_EXISTE]],
          ['repetidos', [conCodigo.id, conCodigo.id]],
          ['uno solo', [conCodigo.id]],
        ];
        for (const [caso, productos] of casos) {
          const respuesta = await enviar('POST', '/admin-api/paquetes', { nombre: 'X', productos });
          expect(respuesta.statusCode, caso).toBe(400);
        }
        const respuesta = await enviar('POST', '/admin-api/paquetes', {
          nombre: 'X',
          productos: [conCodigo.id, sinCodigo.id],
        });
        expect(cuerpo(respuesta)).toMatchObject({
          detalles: [
            { campo: 'productos.1', mensaje: 'Un producto sin código no puede ir en un paquete.' },
          ],
        });
      });
    });

    it('si cambia el código de uno de sus productos, cambia su clave; sin código o repetido, no', async () => {
      await conApp(prisma, async ({ enviar, bd }) => {
        const espalda = await productoEnBd(bd, { codigo: 'E2E-ESP', referencia: 'E-NOVA E2E' });
        const asiento = await productoEnBd(bd, { codigo: 'E2E-ASI', referencia: 'A-NOVA E2E' });
        const paquete = cuerpo<Fila>(
          await enviar('POST', '/admin-api/paquetes', {
            nombre: 'NOVA E2E',
            productos: [espalda.id, asiento.id],
          }),
        );
        const url = `/admin-api/productos/${espalda.id}`;

        expect((await enviar('PATCH', url, { codigo: 'E2E-ESP2' })).statusCode).toBe(200);
        expect(
          await bd.productBundle.findUnique({ where: { id: paquete.id }, select: { clave: true } }),
        ).toEqual({ clave: 'PAQ:E2E-ASI+E2E-ESP2' });
        expect(
          await bd.auditLog.findFirst({
            where: { entidadId: paquete.id },
            orderBy: { id: 'desc' },
            select: { accion: true, antes: true, despues: true },
          }),
        ).toEqual({
          accion: 'paquete.editado',
          antes: { clave: 'PAQ:E2E-ASI+E2E-ESP' },
          despues: { clave: 'PAQ:E2E-ASI+E2E-ESP2' },
        });

        for (const codigo of [null, 'E2E-ASI']) {
          const respuesta = await enviar('PATCH', url, { codigo });
          expect(respuesta.statusCode, String(codigo)).toBe(409);
          expect(cuerpo(respuesta)).toMatchObject({ error: 'en_uso' });
        }
        expect(
          await bd.product.findUnique({ where: { id: espalda.id }, select: { codigo: true } }),
        ).toEqual({ codigo: 'E2E-ESP2' });
      });
    });

    // Revisión de la 3.4: la regla B26 también desde el otro producto, el que no está en
    // el paquete y toma el código de uno que sí.
    it('otro producto no puede tomar el código de uno que está en un paquete', async () => {
      await conApp(prisma, async ({ enviar, bd }) => {
        const espalda = await productoEnBd(bd, { codigo: 'E2E-OE', referencia: 'E-OTRO E2E' });
        const asiento = await productoEnBd(bd, { codigo: 'E2E-OA', referencia: 'A-OTRO E2E' });
        const suelto = await productoEnBd(bd, { codigo: 'E2E-OS', referencia: 'S-OTRO E2E' });
        expect(
          (
            await enviar('POST', '/admin-api/paquetes', {
              nombre: 'OTRO E2E',
              productos: [espalda.id, asiento.id],
            })
          ).statusCode,
        ).toBe(201);

        const editado = await enviar('PATCH', `/admin-api/productos/${suelto.id}`, {
          codigo: 'E2E-OE',
        });
        expect(editado.statusCode).toBe(409);
        expect(cuerpo(editado)).toMatchObject({ error: 'en_uso' });

        const { categoryId } = await bd.product.findUniqueOrThrow({
          where: { id: suelto.id },
          select: { categoryId: true },
        });
        const creado = await enviar('POST', '/admin-api/productos', {
          codigo: 'E2E-OA',
          referencia: 'NUEVO OTRO E2E',
          nombre: 'Nuevo',
          tipo: 'PARTE',
          categoriaId: categoryId,
          descripcion: 'Producto de prueba',
          estado: 'NO_APLICA',
          stock: null,
        });
        expect(creado.statusCode).toBe(409);
        expect(cuerpo(creado)).toMatchObject({ error: 'en_uso' });
        expect(await bd.product.count({ where: { codigo: { in: ['E2E-OE', 'E2E-OA'] } } })).toBe(2);

        // Un código libre sí se puede.
        expect(
          (await enviar('PATCH', `/admin-api/productos/${suelto.id}`, { codigo: 'E2E-OS2' }))
            .statusCode,
        ).toBe(200);
      });
    });

    it('un id en mayúsculas es el mismo producto', async () => {
      await conApp(prisma, async ({ enviar, bd }) => {
        const espalda = await productoEnBd(bd, { codigo: 'E2E-ME', referencia: 'E-MAY E2E' });
        const asiento = await productoEnBd(bd, { codigo: 'E2E-MA', referencia: 'A-MAY E2E' });
        const repetido = await enviar('POST', '/admin-api/paquetes', {
          nombre: 'MAY E2E',
          productos: [espalda.id, espalda.id.toUpperCase()],
        });
        expect(repetido.statusCode).toBe(400);
        const creado = await enviar('POST', '/admin-api/paquetes', {
          nombre: 'MAY E2E',
          productos: [espalda.id.toUpperCase(), asiento.id],
        });
        expect(creado.statusCode).toBe(201);
        expect(cuerpo(creado)).toMatchObject({ clave: 'PAQ:E2E-MA+E2E-ME' });
        const id = cuerpo<Fila>(creado).id;
        expect((await enviar('GET', `/admin-api/paquetes/${id.toUpperCase()}`)).statusCode).toBe(
          200,
        );
      });
    });
  });
});
