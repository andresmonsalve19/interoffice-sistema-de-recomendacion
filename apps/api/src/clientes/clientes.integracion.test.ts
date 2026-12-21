import type { ClientePrisma } from '@interoffice/db';
import { VERSION_SEGUIMIENTO } from '@interoffice/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { clientePruebas, conApp, conBd, cuerpo, TOPE_E2E } from '../pruebas/app-bd.prueba.js';
import { TEXTO_SUPRIMIDO } from './clientes.service.js';

/** Clientes de punta a punta (tarea 3.4). NIT ficticios del rango 999… (context/08). */
describe.skipIf(!conBd)('Clientes del admin contra la BD', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  interface Fila {
    id: string;
    [campo: string]: unknown;
  }

  async function listas(bd: ClientePrisma) {
    const a = await bd.priceList.create({
      data: { numero: 9201, nombre: 'Clientes A E2E' },
      select: { id: true },
    });
    const b = await bd.priceList.create({
      data: { numero: 9202, nombre: 'Clientes B E2E' },
      select: { id: true },
    });
    return { a: a.id, b: b.id };
  }

  const empresa = (listaId: string) => ({
    tipo: 'EMPRESA',
    tipoDoc: 'NIT',
    documento: '999.000.901',
    dv: 6,
    nombre: '  Comercial   E2E S.A.S. ',
    correo: ' Compras@Ejemplo.CO ',
    listaId,
  });

  it('crea con las reglas de la importación (documento, DV, correo) y no repite documentos', async () => {
    await conApp(prisma, async ({ enviar, bd }) => {
      const { a } = await listas(bd);
      const creado = await enviar('POST', '/admin-api/clientes', empresa(a));
      expect(creado.statusCode).toBe(201);
      expect(cuerpo(creado)).toMatchObject({
        documento: '999000901',
        dv: 6,
        nombre: 'Comercial E2E S.A.S.',
        correo: 'compras@ejemplo.co',
        listaId: a,
        origen: 'ADMIN',
        activo: true,
        habeasDataAt: null,
        avisos: [],
      });
      // Mismo número como cédula y mismo correo: se guarda, con los avisos de la importación.
      const mismoNumero = await enviar('POST', '/admin-api/clientes', {
        tipo: 'PERSONA_NATURAL',
        tipoDoc: 'CC',
        documento: '999000901',
        nombre: 'Persona E2E',
        correo: 'compras@ejemplo.co',
        listaId: a,
      });
      expect(mismoNumero.statusCode).toBe(201);
      expect(cuerpo(mismoNumero)).toMatchObject({
        avisos: [
          { campo: 'correo', mensaje: 'Otro cliente tiene el mismo correo.' },
          {
            campo: 'documento',
            mensaje: 'Otro cliente tiene el mismo número con otro tipo de documento.',
          },
        ],
      });
      const repetido = await enviar('POST', '/admin-api/clientes', {
        ...empresa(a),
        documento: '0999000901',
      });
      expect(repetido.statusCode).toBe(409);
      expect(cuerpo(repetido)).toMatchObject({ error: 'duplicado' });

      const casos: [string, Record<string, unknown>, string][] = [
        ['DV errado', { dv: 5 }, 'dv'],
        ['NIT sin DV', { dv: null }, 'dv'],
        ['empresa con cédula', { tipoDoc: 'CC', dv: null }, 'tipoDoc'],
        ['DV en una cédula', { tipo: 'PERSONA_NATURAL', tipoDoc: 'CC' }, 'dv'],
        ['documento con letras', { documento: '99900A901' }, 'documento'],
        ['correo inválido', { correo: 'compras@' }, 'correo'],
        ['nombre invisible', { nombre: 'Comercial\u200BE2E' }, 'nombre'],
        ['lista inexistente', { listaId: '0190f5b8-0000-7000-8000-000000000000' }, 'listaId'],
        ['origen propio', { origen: 'REGISTRO' }, ''],
      ];
      for (const [caso, cambios, campo] of casos) {
        const respuesta = await enviar('POST', '/admin-api/clientes', {
          ...empresa(a),
          documento: '999000902',
          dv: 3,
          ...cambios,
        });
        expect(respuesta.statusCode, caso).toBe(400);
        const { detalles } = cuerpo<{ detalles: { campo: string; mensaje: string }[] }>(respuesta);
        expect(
          detalles.map((d) => d.campo),
          caso,
        ).toContain(campo);
        // Los mensajes nunca repiten el documento, el nombre ni el correo.
        expect(JSON.stringify(detalles)).not.toMatch(/99900|compras|Comercial/i);
      }
      const persona = await enviar('POST', '/admin-api/clientes', {
        tipo: 'PERSONA_NATURAL',
        tipoDoc: 'CC',
        documento: '9990000901',
        nombre: 'Persona E2E',
        correo: 'persona@ejemplo.co',
        listaId: a,
      });
      expect(cuerpo(persona)).toMatchObject({ tipoDoc: 'CC', dv: null });
    });
  });

  it('lista con filtros y busca por nombre, correo o documento', async () => {
    await conApp(prisma, async ({ enviar, bd }) => {
      const { a, b } = await listas(bd);
      await enviar('POST', '/admin-api/clientes', empresa(a));
      await enviar('POST', '/admin-api/clientes', {
        ...empresa(b),
        documento: '999000902',
        dv: 3,
        nombre: 'Otra E2E',
        correo: 'otra@ejemplo.co',
      });
      // Solo los de las listas de esta prueba (la BD puede tener el seed). Una tras otra: en
      // estas pruebas todas las solicitudes comparten una conexión (pruebas/app-bd.prueba.ts).
      const dePrueba = async (consulta: string) => {
        const totales: number[] = [];
        for (const lista of [a, b]) {
          const respuesta = await enviar('GET', `/admin-api/clientes?listaId=${lista}&${consulta}`);
          expect(respuesta.statusCode, consulta).toBe(200);
          totales.push(cuerpo<{ total: number }>(respuesta).total);
        }
        return totales;
      };
      expect(await dePrueba('q=999000902')).toEqual([0, 1]);
      expect(await dePrueba('q=999.000.901')).toEqual([1, 0]);
      expect(await dePrueba('q=COMPRAS@')).toEqual([1, 0]);
      expect(await dePrueba('q=e2e&tipo=EMPRESA&activo=true')).toEqual([1, 1]);
      expect(await dePrueba('activo=false')).toEqual([0, 0]);
      const fila = cuerpo<{ filas: Fila[] }>(
        await enviar('GET', `/admin-api/clientes?listaId=${a}`),
      ).filas[0];
      expect(fila).toMatchObject({ lista: { numero: 9201 }, correo: 'compras@ejemplo.co' });
    });
  });

  it('reasignar la lista, cambiar el correo o desactivar cierra sus sesiones; renombrar no', async () => {
    await conApp(prisma, async ({ enviar, bd }) => {
      const { a, b } = await listas(bd);
      const cliente = cuerpo<Fila>(await enviar('POST', '/admin-api/clientes', empresa(a)));
      const abrirSesion = (n: number) =>
        bd.clientSession.create({
          data: {
            clientId: cliente.id,
            priceListId: a,
            tokenHash: `e2e-cliente-${n}`.padEnd(64, '0'),
            expiresAt: new Date(Date.now() + 60_000),
            ipHash: 'x',
          },
        });
      const url = `/admin-api/clientes/${cliente.id}`;

      await abrirSesion(1);
      const renombrado = await enviar('PATCH', url, { nombre: 'Comercial E2E Renombrada' });
      expect(cuerpo(renombrado)).toMatchObject({ sesionesCerradas: 0 });

      const reasignado = await enviar('PATCH', url, { listaId: b });
      expect(cuerpo(reasignado)).toMatchObject({ listaId: b, sesionesCerradas: 1 });
      expect(
        await bd.clientSession.count({ where: { clientId: cliente.id, revokedAt: null } }),
      ).toBe(0);

      await abrirSesion(2);
      expect(cuerpo(await enviar('PATCH', url, { correo: 'nuevo@ejemplo.co' }))).toMatchObject({
        sesionesCerradas: 1,
      });
      await abrirSesion(3);
      expect(cuerpo(await enviar('PATCH', url, { activo: false }))).toMatchObject({
        activo: false,
        sesionesCerradas: 1,
      });

      // Pasar a persona natural con cédula quita el DV; un NIT con otro número exige su DV.
      const cedula = await enviar('PATCH', url, {
        tipo: 'PERSONA_NATURAL',
        tipoDoc: 'CC',
        documento: '9990000902',
      });
      expect(cuerpo(cedula)).toMatchObject({ tipoDoc: 'CC', dv: null });
      const sinDv = await enviar('PATCH', url, { tipo: 'EMPRESA', tipoDoc: 'NIT' });
      expect(sinDv.statusCode).toBe(400);
      const otroNit = await enviar('PATCH', url, {
        documento: '999000902',
        tipoDoc: 'NIT',
        tipo: 'EMPRESA',
        dv: 3,
      });
      expect(otroNit.statusCode).toBe(200);

      const auditoria = await bd.auditLog.findMany({
        where: { entidadId: cliente.id, accion: 'cliente.editado' },
        orderBy: { id: 'asc' },
        select: { antes: true, despues: true },
      });
      // Sin datos personales: el renombre, el correo y el documento no quedan; que el correo
      // cambió, sí.
      expect(auditoria).toEqual([
        { antes: {}, despues: {} },
        { antes: { priceListId: a }, despues: { priceListId: b } },
        { antes: { correoCambiado: false }, despues: { correoCambiado: true } },
        { antes: { activo: true }, despues: { activo: false } },
        {
          antes: { tipo: 'EMPRESA', tipoDoc: 'NIT' },
          despues: { tipo: 'PERSONA_NATURAL', tipoDoc: 'CC' },
        },
        {
          antes: { tipo: 'PERSONA_NATURAL', tipoDoc: 'CC' },
          despues: { tipo: 'EMPRESA', tipoDoc: 'NIT' },
        },
      ]);
    });
  });

  it('pasar a la lista 2 a quien se registró ya no avisa del correo: entra con su contraseña (ADR-036)', async () => {
    await conApp(prisma, async ({ enviar, bd }) => {
      const { a, b } = await listas(bd);
      const registrado = await bd.client.create({
        data: {
          tipo: 'EMPRESA',
          tipoDoc: 'NIT',
          documento: '999000901',
          dv: 6,
          nombre: 'Registrado E2E',
          email: 'registrado@ejemplo.co',
          priceListId: a,
          origen: 'REGISTRO',
          habeasDataAt: new Date(),
          habeasDataVersion: 'e2e',
        },
        select: { id: true },
      });
      const url = `/admin-api/clientes/${registrado.id}`;
      expect(cuerpo(await enviar('PATCH', url, { listaId: b }))).toMatchObject({ avisos: [] });
    });
  });

  it('retirar el seguimiento lo quita, deja sin nombre lo guardado y lo audita una vez', async () => {
    await conApp(prisma, async ({ enviar, bd }) => {
      const { a } = await listas(bd);
      const cliente = cuerpo<Fila>(await enviar('POST', '/admin-api/clientes', empresa(a)));
      await bd.client.update({
        where: { id: cliente.id },
        data: { seguimientoAt: new Date(), seguimientoVersion: VERSION_SEGUIMIENTO },
      });
      await bd.contactClick.create({
        data: { clientId: cliente.id, valorCarrito: 0n, lineasCarrito: 0 },
      });
      const ruta = `/admin-api/clientes/${cliente.id}/retirar-seguimiento`;
      const r = await enviar('POST', ruta);
      expect(r.statusCode).toBe(200);
      expect(cuerpo(r)).toMatchObject({ seguimientoAt: null, seguimientoVersion: null });
      expect(await bd.contactClick.count({ where: { clientId: cliente.id } })).toBe(0);
      // Sin seguimiento, no cambia nada ni audita otra vez.
      expect((await enviar('POST', ruta)).statusCode).toBe(200);
      const auditoria = await bd.auditLog.findMany({
        where: { entidadId: cliente.id, accion: 'cliente.seguimiento_retirado' },
        select: { antes: true, despues: true },
      });
      expect(auditoria).toEqual([
        {
          antes: { seguimientoVersion: VERSION_SEGUIMIENTO },
          despues: { seguimientoVersion: null },
        },
      ]);
      const otro = '00000000-0000-7000-8000-000000000000';
      expect(
        (await enviar('POST', `/admin-api/clientes/${otro}/retirar-seguimiento`)).statusCode,
      ).toBe(404);
    });
  });

  it('suprimir pide reautenticación y borra sus datos, los destinatarios de sus cotizaciones y sus sesiones', async () => {
    await conApp(prisma, async ({ enviar, bd, reautenticar }) => {
      const { a } = await listas(bd);
      const cliente = cuerpo<Fila>(await enviar('POST', '/admin-api/clientes', empresa(a)));
      await bd.clientSession.create({
        data: {
          clientId: cliente.id,
          priceListId: a,
          tokenHash: 'e2e-suprimir'.padEnd(64, '0'),
          expiresAt: new Date(Date.now() + 60_000),
          ipHash: 'x',
        },
      });
      const cotizacion = await bd.quote.create({
        data: {
          clientId: cliente.id,
          priceListNumero: 9201,
          ivaPorcentaje: 19,
          subtotal: 100n,
          iva: 19n,
          total: 119n,
          enviadaA: ['compras@ejemplo.co', 'comercial@interoffice.invalid'],
          otrosPara: ['jefe@ejemplo.co'],
          cc: ['caja@ejemplo.co'],
          cco: ['ventas@ejemplo.co'],
        },
        select: { id: true },
      });
      const solicitud = await bd.solicitudAsesor.create({
        data: {
          clientId: cliente.id,
          quoteId: cotizacion.id,
          comentario: 'Mi teléfono es 300 111 22 33.',
          productos: [],
        },
        select: { id: true },
      });
      // Una sesión suya sin código cotizó a un correo escrito: la cotización no lleva su id.
      const sinCodigo = await bd.clientSession.create({
        data: {
          clientId: cliente.id,
          priceListId: a,
          tokenHash: 'e2e-suprimir-2'.padEnd(64, '0'),
          expiresAt: new Date(Date.now() + 60_000),
          ipHash: 'x',
        },
        select: { id: true },
      });
      const escrita = await bd.quote.create({
        data: {
          sessionId: sinCodigo.id,
          priceListNumero: 9201,
          ivaPorcentaje: 19,
          subtotal: 100n,
          iva: 19n,
          total: 119n,
          enviadaA: ['escrito@ejemplo.co'],
        },
        select: { id: true },
      });
      // Una sesión de visitante (sin cliente) que pidió un código para él: su cotización y su
      // conversación solo se ubican por el código.
      const visitante = await bd.clientSession.create({
        data: {
          priceListId: a,
          tokenHash: 'e2e-suprimir-3'.padEnd(64, '0'),
          expiresAt: new Date(Date.now() + 60_000),
          ipHash: 'x',
        },
        select: { id: true },
      });
      await bd.otpCode.create({
        data: {
          clientId: cliente.id,
          clientSessionId: visitante.id,
          codeHash: 'x'.repeat(64),
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      const deVisitante = await bd.quote.create({
        data: {
          sessionId: visitante.id,
          priceListNumero: 9201,
          ivaPorcentaje: 19,
          subtotal: 100n,
          iva: 19n,
          total: 119n,
          enviadaA: ['otro.escrito@ejemplo.co'],
        },
        select: { id: true },
      });
      const charla = await bd.conversation.create({
        data: {
          clientSessionId: visitante.id,
          priceListNumero: 9201,
          mensajes: { create: { rol: 'USUARIO', contenido: 'Soy Comercial E2E, NIT 999000901' } },
        },
        select: { id: true },
      });
      // Y otra sesión cualquiera, sin relación con él, que escribió su correo.
      const ajena = await bd.clientSession.create({
        data: {
          priceListId: a,
          tokenHash: 'e2e-suprimir-4'.padEnd(64, '0'),
          expiresAt: new Date(Date.now() + 60_000),
          ipHash: 'x',
        },
        select: { id: true },
      });
      const aSuCorreo = await bd.quote.create({
        data: {
          sessionId: ajena.id,
          priceListNumero: 9201,
          ivaPorcentaje: 19,
          subtotal: 100n,
          iva: 19n,
          total: 119n,
          enviadaA: ['compras@ejemplo.co'],
        },
        select: { id: true },
      });
      const url = `/admin-api/clientes/${cliente.id}`;
      expect((await enviar('DELETE', url)).statusCode).toBe(403);
      await reautenticar();
      expect((await enviar('DELETE', url)).statusCode).toBe(204);
      expect(await bd.client.findUnique({ where: { id: cliente.id } })).toBeNull();
      expect(await bd.clientSession.count({ where: { clientId: cliente.id } })).toBe(0);
      expect(
        await bd.quote.findUnique({
          where: { id: cotizacion.id },
          select: { clientId: true, enviadaA: true, otrosPara: true, cc: true, cco: true },
        }),
      ).toEqual({ clientId: null, enviadaA: [], otrosPara: [], cc: [], cco: [] });
      expect(await bd.solicitudAsesor.count({ where: { id: solicitud.id } })).toBe(0);
      expect(
        await bd.quote.findUnique({ where: { id: escrita.id }, select: { enviadaA: true } }),
      ).toEqual({ enviadaA: [] });
      for (const id of [deVisitante.id, aSuCorreo.id]) {
        expect(await bd.quote.findUnique({ where: { id }, select: { enviadaA: true } })).toEqual({
          enviadaA: [],
        });
      }
      const mensajes = await bd.message.findMany({
        where: { conversationId: charla.id },
        select: { contenido: true },
      });
      expect(mensajes).toEqual([{ contenido: TEXTO_SUPRIMIDO }]);
      const fila = await bd.auditLog.findFirst({
        where: { entidadId: cliente.id, accion: 'cliente.suprimido' },
        select: { antes: true, despues: true },
      });
      expect(fila).toEqual({
        // Las versiones de las autorizaciones quedan como prueba del consentimiento (nulas aquí).
        antes: {
          tipo: 'EMPRESA',
          tipoDoc: 'NIT',
          priceListId: a,
          activo: true,
          origen: 'ADMIN',
          habeasDataVersion: null,
          seguimientoVersion: null,
        },
        despues: null,
      });
      expect((await enviar('DELETE', url)).statusCode).toBe(404);
    });
  });
});
