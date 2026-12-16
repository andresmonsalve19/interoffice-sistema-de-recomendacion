import { randomInt } from 'node:crypto';
import {
  type CarritoCliente,
  COLA_ENVIAR_COTIZACION,
  type CotizacionCreada,
  pesos,
} from '@interoffice/shared';
import { afterAll, describe, expect, it } from 'vitest';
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
import { textoDelPdf } from '@interoffice/cotizacion/pruebas';
import { REGLAS_COTIZACION } from './cotizaciones.controller.js';

type Bd = ContextoE2e['bd'];

/**
 * Carrito y cotización de la web (tarea 6.3). Criterio de docs/01: el PDF coincide con los
 * precios de la BD. Y la seguridad de docs/03 §30: la lista sale de la sesión, el PDF es solo de
 * la sesión que lo pidió y el destino es siempre el correo registrado del cliente (nadie lo
 * elige), con copia oculta a comercial si el admin la fijó.
 */
describe.skipIf(!conBd)('Carrito y cotización del cliente', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  async function listas(bd: Bd) {
    const [l1, l2] = await Promise.all([
      bd.priceList.findFirstOrThrow({ where: { esDefault: true }, select: { id: true } }),
      bd.priceList.findFirstOrThrow({ where: { requiereOtp: true }, select: { id: true } }),
    ]);
    return { l1: l1.id, l2: l2.id };
  }

  /** Un producto con `p1` en la lista 1 y `p2` en la lista 2 (sin precio si es `null`). */
  async function producto(
    bd: Bd,
    p1: number | null,
    p2: number | null,
    extra: { estado?: 'DISPONIBLE' | 'AGOTADO'; stock?: number } = {},
  ) {
    const { l1, l2 } = await listas(bd);
    const referencia = `C63-${randomInt(0, 1e9)}`;
    const { id } = await productoEnBd(bd, { codigo: `${randomInt(1000, 9999)}`, referencia });
    if (extra.estado) {
      await bd.product.update({
        where: { id },
        data: { estado: extra.estado, stock: extra.stock ?? 0 },
      });
    }
    const precios = [
      ...(p1 === null ? [] : [{ priceListId: l1, productId: id, precio: p1 }]),
      ...(p2 === null ? [] : [{ priceListId: l2, productId: id, precio: p2 }]),
    ];
    if (precios.length > 0) await bd.priceListItem.createMany({ data: precios });
    return { id, referencia };
  }

  async function clienteEn(bd: Bd, lista: string, email = 'cliente.prueba@ejemplo.co') {
    return bd.client.create({
      data: {
        tipo: 'PERSONA_NATURAL',
        tipoDoc: 'CC',
        documento: `7${String(randomInt(0, 1e9)).padStart(9, '0')}`,
        nombre: 'Cliente de prueba',
        email,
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

  async function sesionLista1(contexto: ContextoE2e, ip?: string, email?: string) {
    const { l1 } = await listas(contexto.bd);
    const cliente = await clienteEn(contexto.bd, l1, email);
    const respuesta = await contexto.web(
      'POST',
      '/api/cliente/identificar',
      { tipoDoc: 'CC', documento: cliente.documento, turnstile: 'token-de-prueba' },
      ip ? { ip } : {},
    );
    const galleta = galletaCliente(respuesta);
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
    return { cliente, galleta };
  }

  const fijar = (web: ContextoE2e['web'], galleta: string, linea: object) =>
    web('PUT', '/api/cliente/carrito', linea, { galleta });
  const cotizar = (web: ContextoE2e['web'], galleta: string, pedido: object = {}) =>
    web('POST', '/api/cliente/cotizaciones', pedido, { galleta });

  it('sin sesión, el carrito y la cotización responden 401', () =>
    conApp(prisma, async ({ web }) => {
      expect((await web('GET', '/api/cliente/carrito')).statusCode).toBe(401);
      expect((await web('POST', '/api/cliente/cotizaciones', {})).statusCode).toBe(401);
    }));

  it('el carrito suma con la lista de la sesión y no acepta una lista en el cuerpo', () =>
    conApp(prisma, async (contexto) => {
      const p = await producto(contexto.bd, 100_000, 80_000);
      const g1 = await sesionLista1(contexto);
      const r1 = await fijar(contexto.web, g1, { productoId: p.id, cantidad: 3 });
      expect(r1.statusCode).toBe(200);
      const c1 = cuerpo<CarritoCliente>(r1);
      expect(c1.lineas[0]).toMatchObject({ id: p.id, precioSinIva: 100_000, cantidad: 3 });
      expect(c1.totales).toEqual({ subtotal: 300_000, iva: 57_000, total: 357_000 });
      expect(c1).toMatchObject({ cotizable: true, destino: { tipo: 'registrado', correo: null } });

      const { galleta: g2 } = await sesionLista2(contexto);
      await fijar(contexto.web, g2, { productoId: p.id, cantidad: 3 });
      const c2 = cuerpo<CarritoCliente>(
        await contexto.web('GET', '/api/cliente/carrito', undefined, { galleta: g2 }),
      );
      expect(c2.lineas[0]?.precioSinIva).toBe(80_000);
      expect(c2.destino.tipo).toBe('registrado');
      expect(JSON.stringify(c2.destino)).not.toContain('cliente.prueba@');

      const conLista = await fijar(contexto.web, g1, {
        productoId: p.id,
        cantidad: 1,
        priceListId: (await listas(contexto.bd)).l2,
      });
      expect(conLista.statusCode).toBe(400);
    }));

  it('rechaza con 409 lo que no se puede cotizar y no deja cotizar sin precio', () =>
    conApp(prisma, async (contexto) => {
      const agotado = await producto(contexto.bd, 1000, 1000, { estado: 'AGOTADO' });
      const sinPrecio = await producto(contexto.bd, null, 500);
      const g = await sesionLista1(contexto);
      const r1 = await fijar(contexto.web, g, { productoId: agotado.id, cantidad: 1 });
      expect(r1.statusCode).toBe(409);
      expect(cuerpo(r1)).toMatchObject({
        error: 'carrito_rechazado',
        detalles: [{ campo: 'motivo', mensaje: 'AGOTADO' }],
      });
      const r2 = await fijar(contexto.web, g, { productoId: sinPrecio.id, cantidad: 1 });
      expect(cuerpo(r2)).toMatchObject({ detalles: [{ mensaje: 'SIN_PRECIO' }] });
      const vacio = await cotizar(contexto.web, g);
      expect(vacio.statusCode).toBe(409);
      expect(cuerpo(vacio)).toMatchObject({ error: 'carrito_no_cotizable' });
    }));

  it('el PDF coincide con los precios de la BD (criterio de docs/01)', () =>
    conApp(prisma, async (contexto) => {
      const a = await producto(contexto.bd, 410_000, 350_000);
      const b = await producto(contexto.bd, 12_345, 10_000, { estado: 'DISPONIBLE', stock: 5 });
      const g = await sesionLista1(contexto);
      await fijar(contexto.web, g, { productoId: a.id, cantidad: 2 });
      await fijar(contexto.web, g, { productoId: b.id, cantidad: 30 });

      const r = await cotizar(contexto.web, g);
      expect(r.statusCode).toBe(201);
      const creada = cuerpo<CotizacionCreada>(r);
      expect(creada.correoEnCamino).toBe(true);
      // Sin el código verificado no se muestra a qué correo salió.
      expect(creada.correo).toBeNull();
      expect(contexto.encolados.at(-1)).toEqual({
        cola: COLA_ENVIAR_COTIZACION,
        datos: { cotizacionId: creada.id },
      });

      const guardada = await contexto.bd.quote.findUniqueOrThrow({
        where: { id: creada.id },
        include: { items: { orderBy: { orden: 'asc' } } },
      });
      expect(guardada).toMatchObject({
        priceListNumero: 1,
        ivaPorcentaje: 19,
        clientId: null,
        enviadaA: ['cliente.prueba@ejemplo.co'],
        copiaA: null,
        envioEstado: 'PENDIENTE',
      });
      expect(guardada.items.map((i) => [i.referencia, i.cantidad, i.precioUnit])).toEqual([
        [a.referencia, 2, 410_000],
        [b.referencia, 30, 12_345],
      ]);
      expect(guardada.items[1]?.motivoConfirmacion).toBe('SOBRE_STOCK');
      // Los precios guardados son los de la lista 1 en la BD.
      const lista = await contexto.bd.priceListItem.findMany({
        where: { productId: { in: [a.id, b.id] }, lista: { numero: 1 } },
        select: { productId: true, precio: true },
      });
      expect(new Map(lista.map((l) => [l.productId, l.precio]))).toEqual(
        new Map([
          [a.id, 410_000],
          [b.id, 12_345],
        ]),
      );

      const pdf = await contexto.web(
        'GET',
        `/api/cliente/cotizaciones/${creada.id}/pdf`,
        undefined,
        {
          galleta: g,
        },
      );
      expect(pdf.statusCode).toBe(200);
      expect(pdf.headers['content-type']).toBe('application/pdf');
      expect(pdf.headers['cache-control']).toBe('no-store');
      expect(pdf.headers['content-disposition']).toMatch(
        /^attachment; filename="cotizacion-\d{6}\.pdf"$/,
      );
      const { texto } = await textoDelPdf(pdf.rawPayload);
      for (const valor of [
        guardada.subtotal,
        guardada.iva,
        guardada.total,
        410_000n,
        820_000n,
        12_345n,
        370_350n,
      ]) {
        // pdf.js entrega el espacio duro como espacio común.
        expect(texto).toContain(pesos(Number(valor)).replace(/\u00a0/g, ' '));
      }
      expect(Number(guardada.total)).toBe(creada.totales.total);
    }));

  it('el PDF de otra sesión no existe para ella (404)', () =>
    conApp(prisma, async (contexto) => {
      const p = await producto(contexto.bd, 1000, 900);
      const g = await sesionLista1(contexto);
      await fijar(contexto.web, g, { productoId: p.id, cantidad: 1 });
      const { id } = cuerpo<CotizacionCreada>(await cotizar(contexto.web, g));
      const otra = await sesionLista1(contexto);
      const ajena = await contexto.web('GET', `/api/cliente/cotizaciones/${id}/pdf`, undefined, {
        galleta: otra,
      });
      expect(ajena.statusCode).toBe(404);
    }));

  it('con el código verificado va al correo registrado, con copia a comercial', () =>
    conApp(prisma, async (contexto) => {
      const p = await producto(contexto.bd, 1000, 900);
      const { cliente, galleta } = await sesionLista2(contexto);
      await fijar(contexto.web, galleta, { productoId: p.id, cantidad: 2 });
      // Nadie elige el destino: un correo en el cuerpo no se acepta.
      const otro = await cotizar(contexto.web, galleta, { correo: 'otro@ejemplo.co' });
      expect(otro.statusCode).toBe(400);

      await contexto.bd.salesConfig.upsert({
        where: { id: 1 },
        create: { id: 1, correoCopiaCotiza: 'ventas@prueba.test' },
        update: { correoCopiaCotiza: 'ventas@prueba.test' },
      });
      try {
        const r = await cotizar(contexto.web, galleta);
        expect(r.statusCode).toBe(201);
        const creada = cuerpo<CotizacionCreada>(r);
        // Con el código verificado sí se le muestra, enmascarado.
        expect(creada.correo).toBe('c***@ejemplo.co');
        const guardada = await contexto.bd.quote.findUniqueOrThrow({ where: { id: creada.id } });
        expect(guardada).toMatchObject({
          clientId: cliente.id,
          priceListNumero: 2,
          enviadaA: ['cliente.prueba@ejemplo.co'],
          copiaA: 'ventas@prueba.test',
          subtotal: 1800n,
        });
      } finally {
        await contexto.bd.salesConfig.deleteMany({});
      }
    }));

  it('una sesión sin cliente se guarda sin correo, y una conversación ajena es 404', () =>
    conApp(prisma, async (contexto) => {
      const p = await producto(contexto.bd, 1000, 900);
      // Un cliente que el admin desactivó entra como visitante: la sesión no tiene cliente
      // (ADR-010). Si lo desactiva después, la guardia cierra la sesión (401, ADR-011).
      const { l1 } = await listas(contexto.bd);
      const cliente = await clienteEn(contexto.bd, l1, `inactivo.${randomInt(0, 1e9)}@ejemplo.co`);
      await contexto.bd.client.update({ where: { id: cliente.id }, data: { activo: false } });
      const g = galletaCliente(await identificar(contexto.web, cliente.documento));
      if (!g) throw new Error('Sin cookie');
      await fijar(contexto.web, g, { productoId: p.id, cantidad: 1 });
      const encolados = contexto.encolados.length;
      const carrito = await contexto.web('GET', '/api/cliente/carrito', undefined, { galleta: g });
      expect(cuerpo<{ destino: unknown }>(carrito).destino).toEqual({ tipo: 'ninguno' });
      const sinDestino = await cotizar(contexto.web, g);
      expect(sinDestino.statusCode).toBe(201);
      const guardada = cuerpo<CotizacionCreada>(sinDestino);
      expect(guardada).toMatchObject({
        correo: null,
        correoEnCamino: false,
        sinCorreo: 'sin_destino',
      });
      expect(
        await contexto.bd.quote.findUniqueOrThrow({
          where: { id: guardada.id },
          select: { envioEstado: true, enviadaA: true, copiaA: true },
        }),
      ).toEqual({ envioEstado: 'NO_ENVIADA', enviadaA: [], copiaA: null });
      expect(contexto.encolados.length).toBe(encolados);

      const ajena = await contexto.bd.conversation.create({
        data: { priceListNumero: 1 },
        select: { id: true },
      });
      const r = await cotizar(contexto.web, g, { conversacionId: ajena.id });
      expect(r.statusCode).toBe(404);
    }));

  it('si la cola no responde, la cotización queda guardada y marcada', () =>
    conApp(prisma, async (contexto) => {
      const p = await producto(contexto.bd, 1000, 900);
      const g = await sesionLista1(contexto);
      await fijar(contexto.web, g, { productoId: p.id, cantidad: 1 });
      contexto.colaCaida.valor = true;
      const r = await cotizar(contexto.web, g);
      expect(r.statusCode).toBe(201);
      const creada = cuerpo<CotizacionCreada>(r);
      expect(creada.correoEnCamino).toBe(false);
      expect(creada.sinCorreo).toBe('cola');
      const guardada = await contexto.bd.quote.findUniqueOrThrow({ where: { id: creada.id } });
      expect(guardada.envioEstado).toBe('FALLIDA');
    }));

  it('con el tope del correo lleno, la cotización se guarda sin correo y se descarga', () =>
    conApp(prisma, async (contexto) => {
      const p = await producto(contexto.bd, 1000, 900);
      const max = REGLAS_COTIZACION.cotizarCorreo.max;
      const correo = 'destino.limite@ejemplo.co';
      let enviadas = 0;
      let ultimaEnviada: CotizacionCreada | undefined;
      // Varias sesiones desde conexiones distintas: el tope que se llena es el del destino.
      for (let s = 0; enviadas < max; s++) {
        const g = await sesionLista1(contexto, `203.0.113.${s + 1}`, correo);
        await fijar(contexto.web, g, { productoId: p.id, cantidad: 1 });
        for (let i = 0; i < REGLAS_COTIZACION.cotizarSesion.max && enviadas < max; i++) {
          const r = await cotizar(contexto.web, g);
          expect(r.statusCode).toBe(201);
          ultimaEnviada = cuerpo<CotizacionCreada>(r);
          enviadas++;
        }
      }
      const g = await sesionLista1(contexto, '203.0.113.200', correo);
      await fijar(contexto.web, g, { productoId: p.id, cantidad: 1 });
      const encolados = contexto.encolados.length;
      const excedida = await cotizar(contexto.web, g);
      // Nadie se queda sin cotizar porque otro gastó el cupo: se guarda, sin correo. Sin el
      // código, la respuesta es la de un envío: si dijera «tope», confirmaría de quién es el
      // correo (docs/03 §30).
      expect(excedida.statusCode).toBe(201);
      const sinCorreo = cuerpo<CotizacionCreada>(excedida);
      expect({ ...sinCorreo, id: '', numero: 0 }).toEqual({ ...ultimaEnviada, id: '', numero: 0 });
      expect(sinCorreo).toMatchObject({ correoEnCamino: true, sinCorreo: null });
      expect(
        await contexto.bd.quote.findUniqueOrThrow({
          where: { id: sinCorreo.id },
          select: { envioEstado: true },
        }),
      ).toEqual({ envioEstado: 'NO_ENVIADA' });
      expect(contexto.encolados.length).toBe(encolados);
      const pdf = await contexto.web(
        'GET',
        `/api/cliente/cotizaciones/${sinCorreo.id}/pdf`,
        undefined,
        { galleta: g },
      );
      expect(pdf.statusCode).toBe(200);
      // Una etiqueta +algo llega al mismo buzón: cuenta en el mismo tope.
      const g2 = await sesionLista1(contexto, '203.0.113.201', 'destino.limite+2@ejemplo.co');
      await fijar(contexto.web, g2, { productoId: p.id, cantidad: 1 });
      const etiqueta = cuerpo<CotizacionCreada>(await cotizar(contexto.web, g2));
      expect(etiqueta).toMatchObject({ correoEnCamino: true, sinCorreo: null });
      expect(
        await contexto.bd.quote.findUniqueOrThrow({
          where: { id: etiqueta.id },
          select: { envioEstado: true },
        }),
      ).toEqual({ envioEstado: 'NO_ENVIADA' });
      // Otro cliente, con otro correo, sí recibe la suya.
      const g3 = await sesionLista1(contexto, '203.0.113.202', 'otro.destino@ejemplo.co');
      await fijar(contexto.web, g3, { productoId: p.id, cantidad: 1 });
      const otro = await cotizar(contexto.web, g3);
      expect(otro.statusCode).toBe(201);
      expect(cuerpo<CotizacionCreada>(otro).correoEnCamino).toBe(true);
    }));

  // La guardia ya da el 401; la revisión dentro de la transacción cubre la revocación que llega
  // después de la guardia, que esta prueba no alcanza a provocar.
  it('una sesión revocada después de ver el carrito no cotiza (401) ni deja cotización', () =>
    conApp(prisma, async (contexto) => {
      const p = await producto(contexto.bd, 1000, 900);
      const g = await sesionLista1(contexto);
      await fijar(contexto.web, g, { productoId: p.id, cantidad: 1 });
      const antes = await contexto.bd.quote.count();
      // Como cuando el admin le cambia la lista al cliente (ADR-011).
      await contexto.bd.clientSession.updateMany({
        where: { revokedAt: null },
        data: { revokedAt: new Date() },
      });
      const r = await cotizar(contexto.web, g);
      expect(r.statusCode).toBe(401);
      expect(await contexto.bd.quote.count()).toBe(antes);
    }));

  it('cotiza un paquete con el precio del paquete en la lista de la sesión', () =>
    conApp(prisma, async (contexto) => {
      const { l1 } = await listas(contexto.bd);
      const a = await producto(contexto.bd, 1000, 900);
      const b = await producto(contexto.bd, 2000, 1800);
      const paquete = await contexto.bd.productBundle.create({
        data: {
          clave: `PAQ:C63-${randomInt(0, 1e9)}`,
          nombre: 'Juego de prueba',
          items: { create: [{ productId: a.id }, { productId: b.id, orden: 1 }] },
          precios: { create: [{ priceListId: l1, precio: 2500 }] },
        },
        select: { id: true },
      });
      const g = await sesionLista1(contexto);
      const r1 = await fijar(contexto.web, g, { paqueteId: paquete.id, cantidad: 2 });
      expect(r1.statusCode).toBe(200);
      expect(cuerpo<CarritoCliente>(r1).totales.subtotal).toBe(5000);
      const r = await cotizar(contexto.web, g);
      expect(r.statusCode).toBe(201);
      const items = await contexto.bd.quoteItem.findMany({
        where: { quoteId: cuerpo<CotizacionCreada>(r).id },
        select: { bundleId: true, productId: true, codigo: true, cantidad: true, precioUnit: true },
      });
      expect(items).toEqual([
        { bundleId: paquete.id, productId: null, codigo: null, cantidad: 2, precioUnit: 2500 },
      ]);
    }));

  it('el carrito y el PDF tienen tope por conexión, además del de la sesión', () => {
    expect(REGLAS_COTIZACION.carritoIp.max).toBeGreaterThan(REGLAS_COTIZACION.carritoSesion.max);
    expect(REGLAS_COTIZACION.pdfIp.max).toBeGreaterThan(REGLAS_COTIZACION.pdfSesion.max);
    // El global queda por debajo de la cuota diaria del proveedor de correo (context/12 C3).
    expect(REGLAS_COTIZACION.cotizarEscritoGlobal.max).toBeLessThan(300);
  });
});
