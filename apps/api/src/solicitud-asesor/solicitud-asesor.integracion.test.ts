import { randomInt } from 'node:crypto';
import { COLA_SOLICITUD_ASESOR, type SolicitudAsesorCreada } from '@interoffice/shared';
import { afterAll, describe, expect, it } from 'vitest';
import {
  clientePruebas,
  conApp,
  conBd,
  type ContextoE2e,
  cuerpo,
  productoEnBd,
  TOPE_E2E,
} from '../pruebas/app-bd.prueba.js';

const RUTA = '/api/cliente/solicitud-asesor';

/** «Contactar asesor» desde la web (ADR-050). */
describe.skipIf(!conBd)('Contactar asesor', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  async function clienteConProducto({ bd, entrarCliente, web }: ContextoE2e) {
    const lista = await bd.priceList.findFirstOrThrow({
      where: { esDefault: true },
      select: { id: true },
    });
    const cliente = await bd.client.create({
      data: {
        tipo: 'PERSONA_NATURAL',
        tipoDoc: 'CC',
        documento: `7${String(randomInt(0, 1e9)).padStart(9, '0')}`,
        nombre: 'Cliente de prueba',
        email: 'cliente.prueba@ejemplo.co',
        priceListId: lista.id,
        origen: 'ADMIN',
        esPrueba: true,
      },
      select: { id: true, documento: true },
    });
    const referencia = `S50-${randomInt(0, 1e9)}`;
    const producto = await productoEnBd(bd, { codigo: `${randomInt(1000, 9999)}`, referencia });
    await bd.priceListItem.create({
      data: { priceListId: lista.id, productId: producto.id, precio: 1000 },
    });
    const galleta = await entrarCliente(cliente.documento);
    const fijar = (cantidad: number) =>
      web('PUT', '/api/cliente/carrito', { productoId: producto.id, cantidad }, { galleta });
    return { cliente, galleta, referencia, fijar };
  }

  it('sin sesión o desde otro sitio no se envía', () =>
    conApp(prisma, async (contexto) => {
      expect((await contexto.web('POST', RUTA, {})).statusCode).toBe(401);
      const { galleta } = await clienteConProducto(contexto);
      const ajena = await contexto.web(
        'POST',
        RUTA,
        {},
        {
          galleta,
          cabeceras: { origin: 'https://otro.ejemplo' },
        },
      );
      expect(ajena.statusCode).toBe(403);
    }));

  it('guarda el comentario y los productos sin cotizar, y solo una por hora por cliente', () =>
    conApp(prisma, async (contexto) => {
      const { bd, web, encolados } = contexto;
      const { cliente, galleta, referencia, fijar } = await clienteConProducto(contexto);
      await fijar(2);
      // Nadie elige a quién le llega, y el comentario tiene tope.
      for (const malo of [{ para: ['x@y.co'] }, { comentario: 'a'.repeat(501) }]) {
        expect((await web('POST', RUTA, malo, { galleta })).statusCode).toBe(400);
      }
      const r = await web(
        'POST',
        RUTA,
        { comentario: ' Llámenme al 300 111 22 33. ' },
        { galleta },
      );
      expect(r.statusCode).toBe(201);
      expect(cuerpo<SolicitudAsesorCreada>(r)).toEqual({
        correo: 'c***@ejemplo.co',
        cotizacion: null,
      });
      const guardada = await bd.solicitudAsesor.findFirstOrThrow({
        where: { clientId: cliente.id },
      });
      expect(guardada).toMatchObject({
        // Con su teléfono: el cliente lo dejó para que lo llamen.
        comentario: 'Llámenme al 300 111 22 33.',
        quoteId: null,
        envioEstado: 'PENDIENTE',
        productos: [expect.objectContaining({ referencia, cantidad: 2 })],
      });
      expect(encolados.filter((e) => e.cola === COLA_SOLICITUD_ASESOR)).toEqual([
        { cola: COLA_SOLICITUD_ASESOR, datos: { solicitudId: guardada.id } },
      ]);
      // Otra sesión del mismo cliente comparte el tope.
      const otra = await contexto.entrarCliente(cliente.documento);
      expect((await web('POST', RUTA, {}, { galleta: otra })).statusCode).toBe(429);
    }));

  it('adjunta la cotización de esta visita, no la de otra', () =>
    conApp(prisma, async (contexto) => {
      const { bd, web } = contexto;
      const { cliente, galleta, fijar } = await clienteConProducto(contexto);
      await fijar(1);
      const cotizar = async () => {
        const c = await web('POST', '/api/cliente/cotizaciones', {}, { galleta });
        return cuerpo<{ id: string; numero: number }>(c);
      };
      await cotizar();
      const ultima = await cotizar();
      const carrito = await web('GET', '/api/cliente/carrito', undefined, { galleta });
      expect(cuerpo<{ ultimaCotizacion: number }>(carrito).ultimaCotizacion).toBe(ultima.numero);

      const r = await web('POST', RUTA, {}, { galleta });
      expect(cuerpo<SolicitudAsesorCreada>(r).cotizacion).toBe(ultima.numero);
      const guardada = await bd.solicitudAsesor.findFirstOrThrow({
        where: { clientId: cliente.id },
      });
      expect(guardada).toMatchObject({ quoteId: ultima.id, comentario: null, productos: [] });

      await bd.rateLimitHit.deleteMany();
      const otraVisita = await contexto.entrarCliente(cliente.documento);
      const sin = await web('POST', RUTA, {}, { galleta: otraVisita });
      expect(cuerpo<SolicitudAsesorCreada>(sin).cotizacion).toBeNull();
    }));

  it('si la cola no responde, lo dice, no deja la fila y no gasta la solicitud de la hora', () =>
    conApp(prisma, async (contexto) => {
      const { bd, web, colaCaida } = contexto;
      const { cliente, galleta } = await clienteConProducto(contexto);
      colaCaida.valor = true;
      expect((await web('POST', RUTA, {}, { galleta })).statusCode).toBe(503);
      expect(await bd.solicitudAsesor.count({ where: { clientId: cliente.id } })).toBe(0);
      colaCaida.valor = false;
      expect((await web('POST', RUTA, {}, { galleta })).statusCode).toBe(201);
    }));
});
