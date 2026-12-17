import { VERSION_SEGUIMIENTO } from '@interoffice/shared';
import { randomInt, randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import {
  clientePruebas,
  conApp,
  conBd,
  type ContextoE2e,
  productoEnBd,
  TOPE_E2E,
} from '../pruebas/app-bd.prueba.js';
import { REGLAS_DATOS_TABLERO } from './datos-tablero.controller.js';
import { vinculoDeSeguimiento } from './seguimiento.js';
import { REGLA_EVENTOS_CARRITO_SESION } from '../asesor/herramientas/carrito.service.js';
import { Limitador } from '../identificacion/limitador.js';
import { IP_EVALUACION } from '../asesor/sesion-evaluacion.js';

type Bd = ContextoE2e['bd'];

/**
 * Lo que la web manda para el tablero (docs/11 etapa 8, ADR-043): las visitas a la entrada y el
 * clic en «Hablar con un asesor». Sin datos de quien visita; el valor del carrito sale de la
 * lista de la sesión.
 */
describe.skipIf(!conBd)('Datos para el tablero', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  async function lista1(bd: Bd) {
    return (
      await bd.priceList.findFirstOrThrow({ where: { esDefault: true }, select: { id: true } })
    ).id;
  }

  it('cuenta las visitas del día sin guardar nada de quien entra, solo desde la web', () =>
    conApp(prisma, async ({ web, bd }) => {
      await bd.dailyVisit.deleteMany();
      expect((await web('POST', '/api/cliente/visita')).statusCode).toBe(204);
      expect((await web('POST', '/api/cliente/visita')).statusCode).toBe(204);
      const ajena = await web('POST', '/api/cliente/visita', undefined, {
        cabeceras: { origin: 'https://otro.sitio' },
      });
      expect(ajena.statusCode).toBe(403);
      const otroSitio = await web('POST', '/api/cliente/visita', undefined, {
        cabeceras: { 'sec-fetch-site': 'cross-site' },
      });
      expect(otroSitio.statusCode).toBe(403);
      const filas = await bd.dailyVisit.findMany();
      expect(filas).toHaveLength(1);
      expect(filas[0]?.visitas).toBe(2);
      // Solo el día y el número.
      expect(Object.keys(filas[0] ?? {}).sort()).toEqual(['dia', 'visitas']);
    }));

  it('limita las visitas por conexión: pasado el tope responde 429 y deja de contar', () =>
    conApp(prisma, async ({ web, bd }) => {
      await bd.dailyVisit.deleteMany();
      const ip = '203.0.113.80';
      for (let i = 0; i < REGLAS_DATOS_TABLERO.visitaIp.max; i++) {
        expect((await web('POST', '/api/cliente/visita', undefined, { ip })).statusCode).toBe(204);
      }
      expect((await web('POST', '/api/cliente/visita', undefined, { ip })).statusCode).toBe(429);
      const [fila] = await bd.dailyVisit.findMany();
      expect(fila?.visitas).toBe(REGLAS_DATOS_TABLERO.visitaIp.max);
      // Otra conexión sigue contando.
      expect(
        (await web('POST', '/api/cliente/visita', undefined, { ip: '203.0.113.81' })).statusCode,
      ).toBe(204);
    }));

  it('el clic en «Hablar con un asesor» guarda el valor del carrito de la lista de la sesión', () =>
    conApp(prisma, async (contexto) => {
      const { web, bd } = contexto;
      // Solo los de esta prueba (la transacción se deshace al final).
      await bd.contactClick.deleteMany();
      expect((await web('POST', '/api/cliente/contacto')).statusCode).toBe(401);
      const l1 = await lista1(bd);
      const cliente = await bd.client.create({
        data: {
          tipo: 'PERSONA_NATURAL',
          tipoDoc: 'CC',
          documento: `7${String(randomInt(0, 1e9)).padStart(9, '0')}`,
          nombre: 'Cliente del tablero',
          email: 'tablero@ejemplo.co',
          priceListId: l1,
          origen: 'ADMIN',
          esPrueba: true,
          // Aceptó la casilla del seguimiento comercial: el clic se guarda con él (B94 punto 20).
          seguimientoAt: new Date(),
          seguimientoVersion: VERSION_SEGUIMIENTO,
        },
        select: { id: true, documento: true },
      });
      const galleta = await contexto.entrarCliente(cliente.documento);
      const { id } = await productoEnBd(bd, {
        codigo: `${randomInt(1000, 9999)}`,
        referencia: `T8-${randomInt(0, 1e9)}`,
      });
      await bd.priceListItem.create({ data: { priceListId: l1, productId: id, precio: 150_000 } });
      expect(
        (await web('PUT', '/api/cliente/carrito', { productoId: id, cantidad: 3 }, { galleta }))
          .statusCode,
      ).toBe(200);
      // Un valor que mande la web no se usa: el cuerpo se ignora.
      const clic = await web('POST', '/api/cliente/contacto', { valorCarrito: 1 }, { galleta });
      expect(clic.statusCode).toBe(204);
      // Con el riesgo asumido por el usuario (B94 punto 21), con el cliente; sin conversación aún.
      const guardados = await bd.contactClick.findMany({
        select: {
          valorCarrito: true,
          lineasCarrito: true,
          clientId: true,
          conversationId: true,
        },
      });
      expect(guardados).toHaveLength(1);
      expect(Number(guardados[0]?.valorCarrito)).toBe(450_000);
      expect(guardados[0]).toMatchObject({
        lineasCarrito: 1,
        clientId: cliente.id,
        conversationId: null,
      });
      // El cambio del carrito quedó en su historial, como del cliente y con él.
      expect(
        await bd.cartEvent.findMany({
          where: { productId: id },
          select: { tipo: true, origen: true, cantidadDespues: true, clientId: true },
        }),
      ).toEqual([{ tipo: 'AGREGAR', origen: 'CLIENTE', cantidadDespues: 3, clientId: cliente.id }]);
      // Y la sesión quedó marcada para el embudo (ADR-044).
      expect(
        (await bd.clientSession.findFirstOrThrow({ where: { clientId: cliente.id } })).carritoAt,
      ).not.toBeNull();
      // Hasta 10 por hora y sesión; después, 429 sin guardar más.
      for (let i = 1; i < REGLAS_DATOS_TABLERO.contactoSesion.max; i++) {
        await web('POST', '/api/cliente/contacto', undefined, { galleta });
      }
      expect((await web('POST', '/api/cliente/contacto', undefined, { galleta })).statusCode).toBe(
        429,
      );
      expect(await bd.contactClick.count()).toBe(REGLAS_DATOS_TABLERO.contactoSesion.max);
    }));

  it('pasado el cupo de la sesión, el carrito cambia pero el cambio ya no se guarda', () =>
    conApp(prisma, async (contexto) => {
      const { web, bd, app } = contexto;
      const l1 = await lista1(bd);
      const cliente = await bd.client.create({
        data: {
          tipo: 'PERSONA_NATURAL',
          tipoDoc: 'CC',
          documento: `7${String(randomInt(0, 1e9)).padStart(9, '0')}`,
          nombre: 'Cliente del cupo',
          email: 'cupo@ejemplo.co',
          priceListId: l1,
          origen: 'ADMIN',
          esPrueba: true,
        },
        select: { id: true, documento: true },
      });
      const galleta = await contexto.entrarCliente(cliente.documento);
      const sesion = await bd.clientSession.findFirstOrThrow({
        where: { clientId: cliente.id },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      const { id } = await productoEnBd(bd, {
        codigo: `${randomInt(1000, 9999)}`,
        referencia: `T8C-${randomInt(0, 1e9)}`,
      });
      await bd.priceListItem.create({ data: { priceListId: l1, productId: id, precio: 1_000 } });
      const limitador = app.get(Limitador);
      for (let i = 0; i < REGLA_EVENTOS_CARRITO_SESION.max; i++) {
        await limitador.anotar(REGLA_EVENTOS_CARRITO_SESION, sesion.id);
      }
      const cambio = await web(
        'PUT',
        '/api/cliente/carrito',
        { productoId: id, cantidad: 2 },
        { galleta },
      );
      expect(cambio.statusCode).toBe(200);
      expect(await bd.cartItem.count({ where: { sessionId: sesion.id, productId: id } })).toBe(1);
      expect(await bd.cartEvent.count({ where: { productId: id } })).toBe(0);
    }));

  it('las sesiones del set dorado y del optimizador no dejan cambios del carrito', () =>
    conApp(prisma, async (contexto) => {
      const { web, bd } = contexto;
      const l1 = await lista1(bd);
      const cliente = await bd.client.create({
        data: {
          tipo: 'PERSONA_NATURAL',
          tipoDoc: 'CC',
          documento: `7${String(randomInt(0, 1e9)).padStart(9, '0')}`,
          nombre: 'Cliente de evaluación',
          email: 'evaluacion@ejemplo.co',
          priceListId: l1,
          origen: 'ADMIN',
          esPrueba: true,
        },
        select: { id: true, documento: true },
      });
      const galleta = await contexto.entrarCliente(cliente.documento);
      await bd.clientSession.updateMany({
        where: { clientId: cliente.id },
        data: { ipHash: IP_EVALUACION },
      });
      const { id } = await productoEnBd(bd, {
        codigo: `${randomInt(1000, 9999)}`,
        referencia: `T8E-${randomInt(0, 1e9)}`,
      });
      await bd.priceListItem.create({ data: { priceListId: l1, productId: id, precio: 1_000 } });
      expect(
        (await web('PUT', '/api/cliente/carrito', { productoId: id, cantidad: 1 }, { galleta }))
          .statusCode,
      ).toBe(200);
      expect(await bd.cartEvent.count({ where: { productId: id } })).toBe(0);
    }));

  it('con una autorización que cubre el seguimiento, guarda el cliente y su conversación', () =>
    conApp(prisma, async ({ bd }) => {
      const l1 = await lista1(bd);
      const cliente = await bd.client.create({
        data: {
          tipo: 'PERSONA_NATURAL',
          tipoDoc: 'CC',
          documento: `7${String(randomInt(0, 1e9)).padStart(9, '0')}`,
          nombre: 'Cliente con seguimiento',
          email: 'seguimiento@ejemplo.co',
          priceListId: l1,
          origen: 'REGISTRO',
          habeasDataAt: new Date(),
          habeasDataVersion: 'borrador-2026-12',
          // La casilla aparte del seguimiento comercial, con una versión de prueba.
          seguimientoAt: new Date(),
          seguimientoVersion: 'con-seguimiento',
          esPrueba: true,
        },
        select: { id: true },
      });
      const sesion = { id: randomUUID(), clienteVerificadoId: cliente.id };
      // Sin su versión en la lista (la de hoy es otra), nada.
      expect(await vinculoDeSeguimiento(bd, sesion, undefined, { riesgoAsumido: false })).toEqual({
        clientId: null,
        conversationId: null,
      });
      expect(
        await vinculoDeSeguimiento(bd, sesion, undefined, {
          riesgoAsumido: false,
          versiones: ['otra'],
        }),
      ).toEqual({
        clientId: null,
        conversationId: null,
      });
      expect(
        await vinculoDeSeguimiento(bd, sesion, undefined, {
          riesgoAsumido: false,
          versiones: ['con-seguimiento'],
        }),
      ).toEqual({
        clientId: cliente.id,
        conversationId: null,
      });
      const conversacion = randomUUID();
      expect(
        await vinculoDeSeguimiento(bd, sesion, conversacion, {
          riesgoAsumido: false,
          versiones: ['con-seguimiento'],
        }),
      ).toEqual({
        clientId: cliente.id,
        conversationId: conversacion,
      });
    }));
});
