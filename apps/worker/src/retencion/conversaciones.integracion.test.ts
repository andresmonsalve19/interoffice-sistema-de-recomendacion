import { randomUUID } from 'node:crypto';
import { crearClientePrisma, type ClientePrisma } from '@interoffice/db';
import { VERSION_SEGUIMIENTO } from '@interoffice/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { conPuntosDeGuardado } from '../pruebas/puntos-de-guardado.prueba.js';
import { aplicarRetencion } from './conversaciones.js';

/**
 * La retención de las conversaciones contra PostgreSQL real (PRUEBAS_BD=1): cada prueba corre en
 * una transacción que se deshace. La BD puede traer otras conversaciones viejas: por eso se
 * revisan las de la prueba por su id y no los totales.
 */
const conBd = process.env['PRUEBAS_BD'] === '1' && !!process.env['DATABASE_URL'];

class Deshacer extends Error {}

const DIA = 24 * 60 * 60_000;

describe.skipIf(!conBd)('retención de las conversaciones contra la BD', { timeout: 30_000 }, () => {
  const prisma = crearClientePrisma(process.env['DATABASE_URL'] ?? '', { maxConexiones: 2 });
  afterAll(() => prisma.$disconnect());

  async function enTransaccion(prueba: (bd: ClientePrisma) => Promise<void>) {
    await prisma
      .$transaction(async (tx) => {
        await prueba(conPuntosDeGuardado(tx as unknown as ClientePrisma));
        throw new Deshacer();
      })
      .catch((error: unknown) => {
        if (!(error instanceof Deshacer)) throw error;
      });
  }

  async function sesion(bd: ClientePrisma, opciones: { viva: boolean }) {
    const cliente = await bd.client.findFirstOrThrow({
      where: { activo: true },
      select: { id: true, priceListId: true },
      orderBy: { id: 'asc' },
    });
    return bd.clientSession.create({
      data: {
        clientId: cliente.id,
        priceListId: cliente.priceListId,
        tokenHash: `prueba-${randomUUID()}`,
        expiresAt: new Date(Date.now() + (opciones.viva ? 1 : -1) * 3_600_000),
        ipHash: 'x',
      },
      select: { id: true },
    });
  }

  async function conversacion(bd: ClientePrisma, sesionId: string | null, diasAtras: number) {
    const creada = new Date(Date.now() - diasAtras * DIA);
    const fila = await bd.conversation.create({
      data: { clientSessionId: sesionId, priceListNumero: 1, createdAt: creada },
      select: { id: true },
    });
    await bd.message.create({
      data: { conversationId: fila.id, rol: 'USUARIO', contenido: 'Hola', createdAt: creada },
    });
    return fila.id;
  }

  const existe = async (bd: ClientePrisma, id: string) =>
    (await bd.conversation.count({ where: { id } })) === 1;

  it('borra las de más de 90 días con sus mensajes y deja las más nuevas', () =>
    enTransaccion(async (bd) => {
      const cerrada = await sesion(bd, { viva: false });
      const vieja = await conversacion(bd, cerrada.id, 91);
      const anonimizada = await conversacion(bd, null, 120);
      const reciente = await conversacion(bd, cerrada.id, 89);

      const r = await aplicarRetencion(bd);
      expect(r.borradas).toBeGreaterThanOrEqual(2);
      expect(r.pendiente).toBe(false);
      expect(await existe(bd, vieja)).toBe(false);
      expect(await existe(bd, anonimizada)).toBe(false);
      expect(await existe(bd, reciente)).toBe(true);
      expect(
        await bd.message.count({ where: { conversationId: { in: [vieja, anonimizada] } } }),
      ).toBe(0);

      // Una segunda vuelta no encuentra nada más de la prueba.
      await aplicarRetencion(bd);
      expect(await existe(bd, reciente)).toBe(true);
    }));

  it('no toca una vieja cuya sesión sigue abierta (alguien la está usando)', () =>
    enTransaccion(async (bd) => {
      const viva = await sesion(bd, { viva: true });
      const enUso = await conversacion(bd, viva.id, 95);
      await aplicarRetencion(bd);
      expect(await existe(bd, enUso)).toBe(true);
    }));

  it('el uso de la IA queda sin la conversación; sus casos se borran y se auditan', () =>
    enTransaccion(async (bd) => {
      const cerrada = await sesion(bd, { viva: false });
      const vieja = await conversacion(bd, cerrada.id, 100);
      const uso = await bd.usageEvent.create({
        data: {
          agente: 'ASESOR',
          proveedor: 'OPENAI',
          modelo: 'modelo-de-prueba',
          tokensIn: 1,
          tokensOut: 1,
          costoUsd: 0.01,
          conversationId: vieja,
        },
        select: { id: true },
      });
      const caso = await bd.successCase.create({
        data: {
          conversationId: vieja,
          consulta: 'Sillas para una oficina pequeña',
          respuesta: 'Preguntó el uso y recomendó una silla operativa.',
          estado: 'RETIRADO',
          retiradoAt: new Date(),
          modelo: 'openai:text-embedding-3-small',
        },
        select: { id: true },
      });
      const desde = new Date();

      await aplicarRetencion(bd);
      expect(await existe(bd, vieja)).toBe(false);
      const usoDespues = await bd.usageEvent.findUniqueOrThrow({
        where: { id: uso.id },
        select: { conversationId: true },
      });
      expect(usoDespues.conversationId).toBeNull();
      expect(await bd.successCase.count({ where: { id: caso.id } })).toBe(0);

      const auditoria = await bd.auditLog.findMany({
        where: { createdAt: { gte: desde }, actorId: null },
        select: { accion: true, entidad: true, entidadId: true, antes: true, despues: true },
      });
      const borrado = auditoria.find((a) => a.accion === 'caso.borrado');
      expect(borrado).toMatchObject({ entidad: 'SuccessCase', entidadId: caso.id });
      expect(borrado?.antes).toMatchObject({ conversationId: vieja, estado: 'RETIRADO' });
      const resumen = auditoria.find((a) => a.accion === 'conversaciones.retencion');
      expect(resumen?.despues).toMatchObject({ casosBorrados: 1 });
      // Ni el texto del caso ni el de la conversación llegan a la auditoría.
      expect(JSON.stringify(auditoria)).not.toMatch(/Sillas para|Hola/);
    }));

  it('borra los enlaces vencidos para cambiar la contraseña y deja los vigentes (ADR-038)', () =>
    enTransaccion(async (bd) => {
      const cliente = await bd.client.findFirstOrThrow({
        where: { activo: true },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      const enlace = (minutos: number) =>
        bd.clientPasswordReset.create({
          data: {
            clientId: cliente.id,
            tokenHash: randomUUID().replaceAll('-', '').padEnd(64, '0'),
            // Creado 30 minutos antes de vencer, como los de la API.
            createdAt: new Date(Date.now() + (minutos - 30) * 60_000),
            expiresAt: new Date(Date.now() + minutos * 60_000),
          },
          select: { id: true },
        });
      const vencido = await enlace(-5);
      const vigente = await enlace(20);

      const r = await aplicarRetencion(bd);
      expect(r.enlacesBorrados).toBeGreaterThanOrEqual(1);
      const quedan = await bd.clientPasswordReset.findMany({
        where: { id: { in: [vencido.id, vigente.id] } },
        select: { id: true },
      });
      expect(quedan).toEqual([{ id: vigente.id }]);
    }));

  it('deja sin nombre lo que no tiene el seguimiento y quita la huella vieja (ADR-045)', () =>
    enTransaccion(async (bd) => {
      const [con, sin] = await bd.client.findMany({
        where: { activo: true },
        select: { id: true, priceListId: true },
        orderBy: { id: 'asc' },
        take: 2,
      });
      if (!con || !sin) throw new Error('La semilla necesita dos clientes activos.');
      const hace = (dias: number) => new Date(Date.now() - dias * DIA);
      await bd.client.update({
        where: { id: con.id },
        data: { seguimientoAt: hace(5), seguimientoVersion: VERSION_SEGUIMIENTO },
      });
      await bd.client.update({
        where: { id: sin.id },
        data: { seguimientoAt: null, seguimientoVersion: null },
      });
      const clic = (clientId: string, dias: number) =>
        bd.contactClick.create({
          data: { clientId, valorCarrito: 0, lineasCarrito: 0, createdAt: hace(dias) },
          select: { id: true },
        });
      const conDespues = await clic(con.id, 2);
      const conAntes = await clic(con.id, 10);
      const deSin = await clic(sin.id, 2);
      const huella = (dias: number, ipHash: string) =>
        bd.clientSession.create({
          data: {
            clientId: con.id,
            priceListId: con.priceListId,
            tokenHash: `retencion-huella-${dias}-${ipHash}`.padEnd(64, '0'),
            ipHash,
            expiresAt: hace(dias - 1),
            ultimoUsoAt: hace(dias),
          },
          select: { id: true },
        });
      const vieja = await huella(95, 'h1');
      const reciente = await huella(10, 'h2');
      const evaluacion = await huella(95, 'evaluacion');

      await aplicarRetencion(bd);
      const clics = await bd.contactClick.findMany({
        where: { id: { in: [conDespues.id, conAntes.id, deSin.id] } },
        select: { id: true, clientId: true },
      });
      const de = (id: string) => clics.find((c) => c.id === id)?.clientId;
      expect(de(conDespues.id)).toBe(con.id);
      expect(de(conAntes.id)).toBeNull();
      expect(de(deSin.id)).toBeNull();
      const sesiones = await bd.clientSession.findMany({
        where: { id: { in: [vieja.id, reciente.id, evaluacion.id] } },
        select: { id: true, ipHash: true },
      });
      const ip = (id: string) => sesiones.find((x) => x.id === id)?.ipHash;
      expect(ip(vieja.id)).toBe('');
      expect(ip(reciente.id)).toBe('h2');
      expect(ip(evaluacion.id)).toBe('evaluacion');
    }));

  it('borra los datos del tablero de más de 90 días y deja los recientes (ADR-043)', () =>
    enTransaccion(async (bd) => {
      const cliente = await bd.client.findFirstOrThrow({
        where: { activo: true },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      const hace = (dias: number) => new Date(Date.now() - dias * 24 * 60 * 60_000);
      const clic = (dias: number) =>
        bd.contactClick.create({
          data: { clientId: cliente.id, valorCarrito: 0, lineasCarrito: 0, createdAt: hace(dias) },
          select: { id: true },
        });
      const viejo = await clic(95);
      const reciente = await clic(10);
      const solicitud = (dias: number) =>
        bd.solicitudAsesor.create({
          data: { clientId: cliente.id, productos: [], createdAt: hace(dias) },
          select: { id: true },
        });
      const solicitudVieja = await solicitud(95);
      const solicitudReciente = await solicitud(10);
      const evento = await bd.cartEvent.create({
        data: {
          clientId: cliente.id,
          tipo: 'AGREGAR',
          origen: 'CLIENTE',
          cantidadAntes: 0,
          cantidadDespues: 1,
          createdAt: hace(95),
        },
        select: { id: true },
      });
      const lista = await bd.priceList.findFirstOrThrow({ select: { id: true } });
      const sesion = (dias: number) =>
        bd.clientSession.create({
          data: {
            clientId: cliente.id,
            priceListId: lista.id,
            tokenHash: `retencion-carrito-${dias}`.padEnd(64, '0'),
            ipHash: 'x',
            expiresAt: new Date(Date.now() + 60_000),
            carritoAt: hace(dias),
          },
          select: { id: true },
        });
      const sesionVieja = await sesion(95);
      const sesionReciente = await sesion(10);

      const r = await aplicarRetencion(bd);
      expect(r.datosTableroBorrados).toBeGreaterThanOrEqual(2);
      // La marca del carrito (ADR-044) se quita a los 90 días; la sesión se queda.
      const marcas = await bd.clientSession.findMany({
        where: { id: { in: [sesionVieja.id, sesionReciente.id] } },
        select: { id: true, carritoAt: true },
      });
      expect(marcas.find((m) => m.id === sesionVieja.id)?.carritoAt).toBeNull();
      expect(marcas.find((m) => m.id === sesionReciente.id)?.carritoAt).not.toBeNull();
      expect(
        await bd.contactClick.findMany({
          where: { id: { in: [viejo.id, reciente.id] } },
          select: { id: true },
        }),
      ).toEqual([{ id: reciente.id }]);
      expect(await bd.cartEvent.count({ where: { id: evento.id } })).toBe(0);
      // Lo que escribió el cliente al pedir un asesor, con el mismo corte (ADR-050).
      expect(
        await bd.solicitudAsesor.findMany({
          where: { id: { in: [solicitudVieja.id, solicitudReciente.id] } },
          select: { id: true },
        }),
      ).toEqual([{ id: solicitudReciente.id }]);
    }));
});
