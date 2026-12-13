import { randomInt } from 'node:crypto';
import { MAX_IDS_TARJETAS, type TarjetaProducto } from '@interoffice/shared';
import { afterAll, describe, expect, it } from 'vitest';
import {
  clientePruebas,
  conApp,
  conBd,
  type ContextoE2e,
  cuerpo,
  galletaCliente,
  IP_CLIENTE,
  productoEnBd,
  TOPE_E2E,
} from '../../pruebas/app-bd.prueba.js';
import type { Huellas } from '../../identificacion/huellas.js';
import { agruparIp } from '../../identificacion/ip.js';
import { HUELLAS } from '../../identificacion/tokens.js';
import { REGLAS_TARJETAS } from './tarjetas.controller.js';

type Bd = ContextoE2e['bd'];

/** Tarjetas de la web del cliente (tarea 6.2): datos del catálogo y precio de su lista. */
describe.skipIf(!conBd)('Tarjetas de producto del cliente', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  const RUTA = '/api/cliente/tarjetas';

  async function listas(bd: Bd) {
    const [l1, l2] = await Promise.all([
      bd.priceList.findFirstOrThrow({ where: { esDefault: true }, select: { id: true } }),
      bd.priceList.findFirstOrThrow({ where: { requiereOtp: true }, select: { id: true } }),
    ]);
    return { l1: l1.id, l2: l2.id };
  }

  /** Un producto con foto, características y 1.000 en la lista 1 y 800 en la 2. */
  async function productoCompleto(bd: Bd, estado: 'DISPONIBLE' | 'AGOTADO' = 'DISPONIBLE') {
    const { l1, l2 } = await listas(bd);
    const { id } = await productoEnBd(bd, {
      codigo: `C${randomInt(0, 1e9)}`,
      referencia: `T62-${randomInt(0, 1e9)}`,
    });
    await bd.product.update({
      where: { id },
      data: {
        estado,
        stock: estado === 'AGOTADO' ? 0 : 7,
        atributos: {
          caracteristicas: ['Espaldar en malla', 'Base en nailon'],
          mecanismo: 'Sincronizado',
          pagina: 12,
        },
        imagenes: {
          create: [
            { path: 'productos/segunda.webp', alt: 'Segunda', orden: 2 },
            { path: 'productos/primera.webp', alt: 'Silla vista de frente', orden: 1 },
          ],
        },
      },
    });
    await bd.priceListItem.createMany({
      data: [
        { priceListId: l1, productId: id, precio: 1000 },
        { priceListId: l2, productId: id, precio: 800 },
      ],
    });
    return id;
  }

  async function clienteEn(bd: Bd, lista: string) {
    return bd.client.create({
      data: {
        tipo: 'PERSONA_NATURAL',
        tipoDoc: 'CC',
        documento: `6${String(randomInt(0, 1e9)).padStart(9, '0')}`,
        nombre: 'Cliente de prueba',
        email: 'cliente.prueba@ejemplo.co',
        priceListId: lista,
        origen: 'ADMIN',
        esPrueba: true,
      },
      select: { documento: true },
    });
  }

  const identificar = (web: ContextoE2e['web'], documento: string) =>
    web('POST', '/api/cliente/identificar', {
      tipoDoc: 'CC',
      documento,
      turnstile: 'token-de-prueba',
    });

  async function sesionLista1(contexto: ContextoE2e) {
    const { l1 } = await listas(contexto.bd);
    const cliente = await clienteEn(contexto.bd, l1);
    const galleta = galletaCliente(await identificar(contexto.web, cliente.documento));
    if (!galleta) throw new Error('Sin cookie');
    return galleta;
  }

  async function sesionLista2(contexto: ContextoE2e) {
    const { l2 } = await listas(contexto.bd);
    const cliente = await clienteEn(contexto.bd, l2);
    const pendiente = galletaCliente(await identificar(contexto.web, cliente.documento));
    const codigo = contexto.correos.at(-1)?.codigo;
    if (!pendiente || !codigo) throw new Error('Sin código');
    const verificada = await contexto.web(
      'POST',
      '/api/cliente/codigo/verificar',
      { codigo },
      { galleta: pendiente },
    );
    const galleta = galletaCliente(verificada);
    if (!galleta) throw new Error('Sin cookie');
    return galleta;
  }

  const tarjetas = (
    web: ContextoE2e['web'],
    galleta: string | null,
    ids: string[],
    extra: object = {},
  ) => web('POST', RUTA, { ids, ...extra }, { galleta });

  const leer = (respuesta: Awaited<ReturnType<typeof tarjetas>>) =>
    cuerpo<{ tarjetas: TarjetaProducto[] }>(respuesta).tarjetas;

  it('sin sesión responde 401', () =>
    conApp(prisma, async ({ bd, web }) => {
      const id = await productoCompleto(bd);
      expect((await tarjetas(web, null, [id])).statusCode).toBe(401);
    }));

  it('la tarjeta trae lo curado del producto, sin stock, y el precio de cada lista', () =>
    conApp(prisma, async (contexto) => {
      const id = await productoCompleto(contexto.bd);
      const respuesta = await tarjetas(contexto.web, await sesionLista1(contexto), [id]);
      expect(respuesta.statusCode).toBe(200);
      const [tarjeta] = leer(respuesta);
      expect(tarjeta).toMatchObject({
        id,
        tipo: 'producto',
        categoria: 'Prueba E2E',
        estado: 'DISPONIBLE',
        disponibleDesde: null,
        caracteristicas: ['Espaldar en malla', 'Base en nailon'],
        mecanismo: 'Sincronizado',
        brazo: null,
        imagen: { ruta: 'productos/primera.webp', alt: 'Silla vista de frente' },
        items: [],
        precioSinIva: 1000,
      });
      expect(JSON.stringify(tarjeta)).not.toMatch(/stock|pagina|priceList/i);

      const lista2 = await tarjetas(contexto.web, await sesionLista2(contexto), [id]);
      expect(leer(lista2)[0]?.precioSinIva).toBe(800);
    }));

  it('un paquete une sus productos y toma el estado del peor', () =>
    conApp(prisma, async (contexto) => {
      const { bd, web } = contexto;
      const { l1 } = await listas(bd);
      const a = await productoCompleto(bd);
      const b = await productoCompleto(bd, 'AGOTADO');
      const paquete = await bd.productBundle.create({
        data: {
          clave: `t62-${randomInt(0, 1e9)}`,
          nombre: 'Silla con brazos',
          items: {
            create: [
              { productId: a, orden: 0 },
              { productId: b, orden: 1 },
            ],
          },
        },
        select: { id: true },
      });
      await bd.priceListItem.create({
        data: { priceListId: l1, bundleId: paquete.id, precio: 5000 },
      });
      const [tarjeta] = leer(await tarjetas(web, await sesionLista1(contexto), [paquete.id]));
      const refs = await bd.product.findMany({
        where: { id: { in: [a, b] } },
        select: { id: true, referencia: true },
      });
      const ref = (id: string) => refs.find((r) => r.id === id)?.referencia;
      expect(tarjeta).toMatchObject({
        id: paquete.id,
        tipo: 'paquete',
        nombre: 'Silla con brazos',
        referencia: `${ref(a)} + ${ref(b)}`,
        codigo: null,
        estado: 'AGOTADO',
        caracteristicas: [],
        imagen: { ruta: 'productos/primera.webp' },
        items: [
          { id: a, referencia: ref(a) },
          { id: b, referencia: ref(b) },
        ],
        precioSinIva: 5000,
      });
    }));

  it('en el orden pedido, sin repetir, sin inactivos ni desconocidos; sin precio es null', () =>
    conApp(prisma, async (contexto) => {
      const { bd, web } = contexto;
      const conPrecio = await productoCompleto(bd);
      const sinPrecio = (await productoEnBd(bd, { codigo: null, referencia: 'T62-SIN' })).id;
      const inactivo = await productoCompleto(bd);
      await bd.product.update({ where: { id: inactivo }, data: { activo: false } });
      const desconocido = '00000000-0000-7000-8000-000000000000';
      const respuesta = await tarjetas(web, await sesionLista1(contexto), [
        sinPrecio,
        inactivo,
        conPrecio,
        desconocido,
        sinPrecio,
      ]);
      expect(leer(respuesta).map((t) => [t.id, t.precioSinIva])).toEqual([
        [sinPrecio, null],
        [conPrecio, 1000],
      ]);
    }));

  it('el cuerpo no elige la lista y los ids tienen tope', () =>
    conApp(prisma, async (contexto) => {
      const id = await productoCompleto(contexto.bd);
      const { l2 } = await listas(contexto.bd);
      const galleta = await sesionLista1(contexto);
      const web = contexto.web;
      expect((await tarjetas(web, galleta, [id], { priceListId: l2 })).statusCode).toBe(400);
      expect((await tarjetas(web, galleta, [])).statusCode).toBe(400);
      const muchos = Array.from({ length: MAX_IDS_TARJETAS + 1 }, () => id);
      expect((await tarjetas(web, galleta, muchos)).statusCode).toBe(400);
      expect((await tarjetas(web, galleta, ['no-es-uuid'])).statusCode).toBe(400);
    }));

  it('limita las consultas por sesión', () =>
    conApp(prisma, async (contexto) => {
      const id = await productoCompleto(contexto.bd);
      const galleta = await sesionLista1(contexto);
      for (let i = 0; i < REGLAS_TARJETAS.sesion.max; i++) {
        expect((await tarjetas(contexto.web, galleta, [id])).statusCode).toBe(200);
      }
      expect((await tarjetas(contexto.web, galleta, [id])).statusCode).toBe(429);
    }));

  it('lista 2 sin el código del correo ve la lista 1', () =>
    conApp(prisma, async (contexto) => {
      const id = await productoCompleto(contexto.bd);
      const { l2 } = await listas(contexto.bd);
      const cliente = await clienteEn(contexto.bd, l2);
      const pendiente = galletaCliente(await identificar(contexto.web, cliente.documento));
      if (!pendiente) throw new Error('Sin cookie');
      const respuesta = await tarjetas(contexto.web, pendiente, [id]);
      expect(respuesta.statusCode).toBe(200);
      expect(leer(respuesta)[0]?.precioSinIva).toBe(1000);
    }));

  it('un paquete con un producto inactivo no aparece', () =>
    conApp(prisma, async (contexto) => {
      const { bd, web } = contexto;
      const { l1 } = await listas(bd);
      const a = await productoCompleto(bd);
      const b = await productoCompleto(bd);
      await bd.product.update({ where: { id: b }, data: { activo: false } });
      const paquete = await bd.productBundle.create({
        data: {
          clave: `t62-${randomInt(0, 1e9)}`,
          nombre: 'Paquete con inactivo',
          items: {
            create: [
              { productId: a, orden: 0 },
              { productId: b, orden: 1 },
            ],
          },
        },
        select: { id: true },
      });
      await bd.priceListItem.create({
        data: { priceListId: l1, bundleId: paquete.id, precio: 5000 },
      });
      const respuesta = await tarjetas(web, await sesionLista1(contexto), [paquete.id, a]);
      expect(leer(respuesta).map((t) => t.id)).toEqual([a]);
    }));

  it('rechaza otro origen y otro sitio', () =>
    conApp(prisma, async (contexto) => {
      const id = await productoCompleto(contexto.bd);
      const galleta = await sesionLista1(contexto);
      const ajeno = await contexto.web(
        'POST',
        RUTA,
        { ids: [id] },
        { galleta, cabeceras: { origin: 'https://otro.ejemplo' } },
      );
      expect(ajeno.statusCode).toBe(403);
      const otroSitio = await contexto.web(
        'POST',
        RUTA,
        { ids: [id] },
        { galleta, cabeceras: { 'sec-fetch-site': 'cross-site' } },
      );
      expect(otroSitio.statusCode).toBe(403);
    }));

  it('comparte el cupo con /api/cliente/precios', () =>
    conApp(prisma, async (contexto) => {
      const id = await productoCompleto(contexto.bd);
      const galleta = await sesionLista1(contexto);
      const mitad = REGLAS_TARJETAS.sesion.max / 2;
      for (let i = 0; i < mitad; i++) {
        const precios = await contexto.web(
          'POST',
          '/api/cliente/precios',
          { ids: [id] },
          { galleta },
        );
        expect(precios.statusCode).toBe(200);
      }
      for (let i = 0; i < REGLAS_TARJETAS.sesion.max - mitad; i++) {
        expect((await tarjetas(contexto.web, galleta, [id])).statusCode).toBe(200);
      }
      expect((await tarjetas(contexto.web, galleta, [id])).statusCode).toBe(429);
    }));

  it('limita las consultas por conexión aunque cambie la sesión', () =>
    conApp(prisma, async (contexto) => {
      const id = await productoCompleto(contexto.bd);
      const galleta = await sesionLista1(contexto);
      // Llena el cupo de la IP sin 300 solicitudes: las mismas filas que dejaría el limitador.
      const huellas = contexto.app.get<Huellas>(HUELLAS);
      const clave = huellas.limite(REGLAS_TARJETAS.ip.nombre, agruparIp(IP_CLIENTE));
      await contexto.bd.rateLimitHit.createMany({
        data: Array.from({ length: REGLAS_TARJETAS.ip.max }, () => ({ clave })),
      });
      const pasada = await tarjetas(contexto.web, galleta, [id]);
      expect(pasada.statusCode).toBe(429);
      expect(cuerpo(pasada)).toMatchObject({ error: 'demasiados_intentos' });
      const otraIp = await contexto.web(
        'POST',
        RUTA,
        { ids: [id] },
        { galleta, ip: '203.0.113.9' },
      );
      expect(otraIp.statusCode).toBe(200);
    }));
});
