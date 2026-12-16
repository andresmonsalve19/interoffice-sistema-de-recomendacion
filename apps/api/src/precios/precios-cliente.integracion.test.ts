import { createHash, randomInt } from 'node:crypto';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { ModulesContainer } from '@nestjs/core';
import { afterAll, describe, expect, it } from 'vitest';
import { ImagenesPublicasController } from '../catalogo/imagenes-publicas.controller.js';
import { IdentificacionController } from '../identificacion/identificacion.controller.js';
import { GuardiaCliente } from '../sesion-cliente/guardia-cliente.js';
import {
  clientePruebas,
  conApp,
  conBd,
  type ContextoE2e,
  cuerpo,
  galletaCliente,
  productoEnBd,
  TOPE_E2E,
} from '../pruebas/app-bd.prueba.js';
import { REGLAS_PRECIOS } from './precios-cliente.controller.js';

type Bd = ContextoE2e['bd'];
type Precio = { id: string; tipo: 'producto' | 'paquete'; precioSinIva: number | null };

/**
 * Sesión del cliente atada a su lista en el servidor (tarea 3.7). Criterio de docs/01: cambiar
 * la cookie o el cuerpo no cambia la lista.
 */
describe.skipIf(!conBd)('Precios con la lista de la sesión', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  const RUTA = '/api/cliente/precios';
  const hashDe = (token: string) => createHash('sha256').update(token).digest('hex');

  async function listas(bd: Bd) {
    const [l1, l2] = await Promise.all([
      bd.priceList.findFirstOrThrow({ where: { esDefault: true }, select: { id: true } }),
      bd.priceList.findFirstOrThrow({ where: { requiereOtp: true }, select: { id: true } }),
    ]);
    return { l1: l1.id, l2: l2.id };
  }

  /** Un producto con 1.000 en la lista 1 y 800 en la lista 2. */
  async function productoConPrecios(bd: Bd) {
    const { l1, l2 } = await listas(bd);
    const producto = await productoEnBd(bd, {
      codigo: null,
      referencia: `P37-${randomInt(0, 1e9)}`,
    });
    await bd.priceListItem.createMany({
      data: [
        { priceListId: l1, productId: producto.id, precio: 1000 },
        { priceListId: l2, productId: producto.id, precio: 800 },
      ],
    });
    return producto.id;
  }

  async function clienteEn(bd: Bd, lista: string) {
    return bd.client.create({
      data: {
        tipo: 'PERSONA_NATURAL',
        tipoDoc: 'CC',
        documento: `7${String(randomInt(0, 1e9)).padStart(9, '0')}`,
        nombre: 'Cliente de prueba',
        email: 'cliente.prueba@ejemplo.co',
        priceListId: lista,
        origen: 'ADMIN',
        esPrueba: true,
      },
      select: { id: true, documento: true },
    });
  }

  const identificar = (web: ContextoE2e['web'], documento: string) =>
    web('POST', '/api/cliente/identificar', {
      tipoDoc: 'CC',
      documento,
      turnstile: 'token-de-prueba',
    });

  /** Identifica a un cliente de la lista 1: entra sin código. */
  async function sesionLista1(contexto: ContextoE2e) {
    const { l1 } = await listas(contexto.bd);
    const cliente = await clienteEn(contexto.bd, l1);
    const galleta = galletaCliente(await identificar(contexto.web, cliente.documento));
    if (!galleta) throw new Error('Sin cookie');
    return { cliente, galleta };
  }

  /** Identifica a un cliente de la lista 2 y verifica el código. */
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
    return { cliente, pendiente, galleta };
  }

  const precios = async (
    web: ContextoE2e['web'],
    galleta: string | null,
    ids: string[],
    extra: object = {},
  ) => web('POST', RUTA, { ids, ...extra }, { galleta });

  const primerPrecio = (respuesta: Awaited<ReturnType<typeof precios>>) =>
    cuerpo<{ precios: Precio[] }>(respuesta).precios[0]?.precioSinIva;

  it('sin sesión, o con una cookie inventada, responde 401', () =>
    conApp(prisma, async ({ bd, web }) => {
      const id = await productoConPrecios(bd);
      const sinGalleta = await precios(web, null, [id]);
      expect(sinGalleta.statusCode).toBe(401);
      expect(cuerpo(sinGalleta)).toMatchObject({ error: 'sin_sesion' });
      const inventada = await precios(web, 'a'.repeat(43), [id]);
      expect(inventada.statusCode).toBe(401);
    }));

  it('la lista 1 ve sus precios; la 2, verificada, los suyos', () =>
    conApp(prisma, async (contexto) => {
      const id = await productoConPrecios(contexto.bd);
      const { galleta: g1 } = await sesionLista1(contexto);
      expect(primerPrecio(await precios(contexto.web, g1, [id]))).toBe(1000);
      const { pendiente, galleta: g2 } = await sesionLista2(contexto);
      expect(primerPrecio(await precios(contexto.web, g2, [id]))).toBe(800);
      // La sesión que esperaba el código se cerró al verificarlo.
      expect((await precios(contexto.web, pendiente, [id])).statusCode).toBe(401);
    }));

  it('mientras espera el código, la sesión tiene la lista por defecto', () =>
    conApp(prisma, async (contexto) => {
      const id = await productoConPrecios(contexto.bd);
      const { l2 } = await listas(contexto.bd);
      const cliente = await clienteEn(contexto.bd, l2);
      const pendiente = galletaCliente(await identificar(contexto.web, cliente.documento));
      expect(primerPrecio(await precios(contexto.web, pendiente, [id]))).toBe(1000);
    }));

  it('el cuerpo no elige la lista: un campo de más es 400', () =>
    conApp(prisma, async (contexto) => {
      const id = await productoConPrecios(contexto.bd);
      const { l2 } = await listas(contexto.bd);
      const { galleta } = await sesionLista1(contexto);
      for (const extra of [{ priceListId: l2 }, { lista: 2 }, { listaId: l2 }]) {
        const respuesta = await precios(contexto.web, galleta, [id], extra);
        expect(respuesta.statusCode).toBe(400);
      }
      // Ni por la URL.
      const porUrl = await contexto.web(
        'POST',
        `${RUTA}?priceListId=${l2}`,
        { ids: [id] },
        {
          galleta,
        },
      );
      expect(primerPrecio(porUrl)).toBe(1000);
    }));

  it('una cookie alterada no da otra lista', () =>
    conApp(prisma, async (contexto) => {
      const id = await productoConPrecios(contexto.bd);
      const { galleta } = await sesionLista1(contexto);
      const ultimo = galleta.at(-1) === 'A' ? 'B' : 'A';
      const alterada = `${galleta.slice(0, -1)}${ultimo}`;
      expect((await precios(contexto.web, alterada, [id])).statusCode).toBe(401);
    }));

  it('una sesión incoherente con la BD se cierra (cambio por fuera del CRUD)', () =>
    conApp(prisma, async (contexto) => {
      const { bd, web } = contexto;
      const id = await productoConPrecios(bd);
      const { l1, l2 } = await listas(bd);

      // El cliente pasa a la lista 1 sin pasar por el CRUD: su sesión de la lista 2 no sirve.
      const a = await sesionLista2(contexto);
      await bd.client.update({ where: { id: a.cliente.id }, data: { priceListId: l1 } });
      expect((await precios(web, a.galleta, [id])).statusCode).toBe(401);
      const cerrada = await bd.clientSession.findUniqueOrThrow({
        where: { tokenHash: hashDe(a.galleta) },
        select: { revokedAt: true },
      });
      expect(cerrada.revokedAt).not.toBeNull();

      // Un cliente desactivado a mano.
      const b = await sesionLista1(contexto);
      await bd.client.update({ where: { id: b.cliente.id }, data: { activo: false } });
      expect((await precios(web, b.galleta, [id])).statusCode).toBe(401);

      // Una sesión sin código que alguien pasa a la lista 2 en la BD.
      const c = await sesionLista1(contexto);
      await bd.client.update({ where: { id: c.cliente.id }, data: { priceListId: l2 } });
      await bd.clientSession.update({
        where: { tokenHash: hashDe(c.galleta) },
        data: { priceListId: l2 },
      });
      expect((await precios(web, c.galleta, [id])).statusCode).toBe(401);

      // Un visitante (sin cliente) con una lista que no es la de defecto.
      const d = await sesionLista2(contexto);
      const pendiente = await bd.clientSession.findFirstOrThrow({
        where: { tokenHash: hashDe(d.pendiente) },
        select: { id: true },
      });
      await bd.clientSession.update({
        where: { id: pendiente.id },
        data: { priceListId: l2, revokedAt: null },
      });
      expect((await precios(web, d.pendiente, [id])).statusCode).toBe(401);
    }));

  it('el estado de la web usa la misma revisión y cierra la sesión incoherente', () =>
    conApp(prisma, async (contexto) => {
      const { bd, web } = contexto;
      const { l1 } = await listas(bd);
      const { cliente, galleta } = await sesionLista2(contexto);
      const estado = () => web('GET', '/api/cliente/sesion', undefined, { galleta });
      expect(cuerpo(await estado())).toMatchObject({
        estado: 'ACCESO',
        nombre: 'Cliente de prueba',
      });
      // Sin pasar antes por /precios: es el estado el que la revisa.
      await bd.client.update({ where: { id: cliente.id }, data: { priceListId: l1 } });
      expect(cuerpo(await estado())).toEqual({ estado: 'SIN_SESION' });
      const cerrada = await bd.clientSession.findUniqueOrThrow({
        where: { tokenHash: hashDe(galleta) },
        select: { revokedAt: true },
      });
      expect(cerrada.revokedAt).not.toBeNull();
    }));

  it('la lista 1 sin código da solo el nombre para el saludo (B55), no el correo ni la lista', () =>
    conApp(prisma, async (contexto) => {
      const { galleta } = await sesionLista1(contexto);
      const estado = await contexto.web('GET', '/api/cliente/sesion', undefined, { galleta });
      const datos = cuerpo<Record<string, unknown>>(estado);
      expect(datos).toMatchObject({ estado: 'ACCESO' });
      expect(typeof datos.nombre).toBe('string');
      expect(Object.keys(datos).sort()).toEqual(['estado', 'etiqueta', 'huella', 'nombre']);
    }));

  it('solo productos activos y paquetes con todos sus productos activos, sin repetir', () =>
    conApp(prisma, async (contexto) => {
      const { bd, web } = contexto;
      const { l1 } = await listas(bd);
      const conPrecio = await productoConPrecios(bd);
      const sinPrecio = (await productoEnBd(bd, { codigo: null, referencia: 'P37-SIN' })).id;
      const inactivo = await productoConPrecios(bd);
      await bd.product.update({ where: { id: inactivo }, data: { activo: false } });
      const paquete = await bd.productBundle.create({
        data: {
          clave: 'p37-bueno',
          nombre: 'Paquete',
          items: { create: [{ productId: conPrecio }] },
        },
        select: { id: true },
      });
      // Sin productos (solo por fuera del CRUD, que exige 2): no se ofrece.
      const paqueteVacio = await bd.productBundle.create({
        data: { clave: 'p37-vacio', nombre: 'Paquete vacío' },
        select: { id: true },
      });
      const paqueteConInactivo = await bd.productBundle.create({
        data: {
          clave: 'p37-malo',
          nombre: 'Paquete con inactivo',
          items: { create: [{ productId: conPrecio }, { productId: inactivo }] },
        },
        select: { id: true },
      });
      await bd.priceListItem.createMany({
        data: [
          { priceListId: l1, bundleId: paquete.id, precio: 5000 },
          { priceListId: l1, bundleId: paqueteConInactivo.id, precio: 6000 },
          { priceListId: l1, bundleId: paqueteVacio.id, precio: 7000 },
        ],
      });
      const { galleta } = await sesionLista1(contexto);
      const desconocido = '00000000-0000-7000-8000-000000000000';
      const respuesta = await precios(web, galleta, [
        sinPrecio,
        conPrecio,
        inactivo,
        paquete.id,
        paqueteConInactivo.id,
        paqueteVacio.id,
        desconocido,
        conPrecio,
      ]);
      expect(respuesta.statusCode).toBe(200);
      expect(cuerpo<{ precios: Precio[] }>(respuesta).precios).toEqual([
        { id: sinPrecio, tipo: 'producto', precioSinIva: null },
        { id: conPrecio, tipo: 'producto', precioSinIva: 1000 },
        { id: paquete.id, tipo: 'paquete', precioSinIva: 5000 },
      ]);
    }));

  it('rechaza otro origen, otro sitio y cuerpos fuera de tope', () =>
    conApp(prisma, async (contexto) => {
      const id = await productoConPrecios(contexto.bd);
      const { galleta } = await sesionLista1(contexto);
      const ajeno = await contexto.web(
        'POST',
        RUTA,
        { ids: [id] },
        {
          galleta,
          cabeceras: { origin: 'https://otro.ejemplo' },
        },
      );
      expect(ajeno.statusCode).toBe(403);
      const otroSitio = await contexto.web(
        'POST',
        RUTA,
        { ids: [id] },
        {
          galleta,
          cabeceras: { 'sec-fetch-site': 'cross-site' },
        },
      );
      expect(otroSitio.statusCode).toBe(403);
      expect((await precios(contexto.web, galleta, [])).statusCode).toBe(400);
      const muchos = Array.from({ length: 51 }, () => id);
      expect((await precios(contexto.web, galleta, muchos)).statusCode).toBe(400);
      expect((await precios(contexto.web, galleta, ['no-es-uuid'])).statusCode).toBe(400);
    }));

  it('limita las consultas por sesión', () =>
    conApp(prisma, async (contexto) => {
      const id = await productoConPrecios(contexto.bd);
      const { galleta } = await sesionLista1(contexto);
      for (let i = 0; i < REGLAS_PRECIOS.sesion.max; i++) {
        expect((await precios(contexto.web, galleta, [id])).statusCode).toBe(200);
      }
      const pasada = await precios(contexto.web, galleta, [id]);
      expect(pasada.statusCode).toBe(429);
      expect(cuerpo(pasada)).toMatchObject({ error: 'demasiados_intentos' });
      // Otra sesión desde la misma conexión sigue.
      const otra = await sesionLista1(contexto);
      expect((await precios(contexto.web, otra.galleta, [id])).statusCode).toBe(200);
    }));

  it('toda ruta bajo /api/cliente, salvo la identificación y las fotos, pasa por GuardiaCliente', () =>
    conApp(prisma, ({ app }) => {
      const sinGuardia: string[] = [];
      let revisadas = 0;
      for (const modulo of app.get(ModulesContainer).values()) {
        for (const { metatype } of modulo.controllers.values()) {
          // La identificación crea la sesión; las fotos del catálogo son públicas (docs/03 §29).
          const publicos: unknown[] = [IdentificacionController, ImagenesPublicasController];
          if (typeof metatype !== 'function' || publicos.includes(metatype)) continue;
          const base = String(Reflect.getMetadata(PATH_METADATA, metatype) ?? '');
          if (!/^\/?api\/cliente(\/|$)/.test(base)) continue;
          const deClase = (Reflect.getMetadata(GUARDS_METADATA, metatype) ?? []) as unknown[];
          const prototipo = metatype.prototype as Record<string, unknown>;
          for (const nombre of Object.getOwnPropertyNames(prototipo)) {
            const metodo = prototipo[nombre];
            if (typeof metodo !== 'function') continue;
            if (Reflect.getMetadata(METHOD_METADATA, metodo) === undefined) continue;
            revisadas++;
            const deMetodo = (Reflect.getMetadata(GUARDS_METADATA, metodo) ?? []) as unknown[];
            if (![...deClase, ...deMetodo].includes(GuardiaCliente)) {
              sinGuardia.push(`${metatype.name}.${nombre}`);
            }
          }
        }
      }
      expect(revisadas).toBeGreaterThan(0);
      expect(sinGuardia).toEqual([]);
      return Promise.resolve();
    }));
});
