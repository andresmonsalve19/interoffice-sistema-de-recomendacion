import { randomInt } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { diaEnColombia } from '../comun/fecha-colombia.js';
import { VERSION_SEGUIMIENTO } from '@interoffice/shared';
import { TableroService } from './tablero.service.js';
import {
  clientePruebas,
  conApp,
  conBd,
  type ContextoE2e,
  cuerpo,
  productoEnBd,
  TOPE_E2E,
} from '../pruebas/app-bd.prueba.js';

type Bd = ContextoE2e['bd'];

const HORA = 60 * 60_000;
const DIA = 24 * HORA;

/** Los últimos 30 días de Colombia, hasta hoy. */
function ultimos30() {
  const ahora = Date.now();
  return {
    desde: diaEnColombia(new Date(ahora - 29 * DIA)),
    hasta: diaEnColombia(new Date(ahora)),
  };
}

/** Un cliente con su sesión, una conversación con un mensaje y una cotización enviada. */
async function sembrar(
  bd: Bd,
  opciones: { ipHash?: string; nombre?: string; seguimiento?: string | null } = {},
) {
  const lista2 = await bd.priceList.findFirstOrThrow({
    where: { numero: 2 },
    select: { id: true },
  });
  const hace2dias = new Date(Date.now() - 2 * DIA);
  const cliente = await bd.client.create({
    data: {
      tipo: 'EMPRESA',
      tipoDoc: 'NIT',
      // La BD pide el dígito de verificación con el NIT (no revisa que cuadre).
      dv: 0,
      documento: `9${String(randomInt(0, 1e8)).padStart(8, '0')}`,
      nombre: opciones.nombre ?? 'COMERCIALIZADORA TABLERO',
      email: `tablero-${randomInt(0, 1e9)}@ejemplo.invalid`,
      priceListId: lista2.id,
      origen: 'ADMIN',
      esPrueba: true,
      // Por defecto aceptó la casilla del seguimiento comercial: sale con nombre (B94 punto 20).
      ...(opciones.seguimiento === null
        ? {}
        : {
            seguimientoVersion: opciones.seguimiento ?? VERSION_SEGUIMIENTO,
            seguimientoAt: new Date(),
          }),
    },
    select: { id: true },
  });
  const sesion = await bd.clientSession.create({
    data: {
      clientId: cliente.id,
      priceListId: lista2.id,
      tokenHash: `tablero-${randomInt(0, 1e9)}`.padEnd(64, '0'),
      expiresAt: new Date(Date.now() + HORA),
      ipHash: opciones.ipHash ?? 'x',
      createdAt: hace2dias,
      carritoAt: hace2dias,
    },
    select: { id: true },
  });
  const conversacion = await bd.conversation.create({
    data: { clientSessionId: sesion.id, priceListNumero: 2, createdAt: hace2dias },
    select: { id: true },
  });
  await bd.message.createMany({
    data: [
      { conversationId: conversacion.id, rol: 'USUARIO', contenido: 'Hola', createdAt: hace2dias },
      {
        conversationId: conversacion.id,
        rol: 'USUARIO',
        contenido: 'Quiero 2 sillas',
        createdAt: new Date(hace2dias.getTime() + 4 * 60_000),
      },
    ],
  });
  const { id: productoId } = await productoEnBd(bd, {
    codigo: `${randomInt(1000, 9999)}`,
    referencia: `TAB-${randomInt(0, 1e9)}`,
  });
  const cotizacion = await bd.quote.create({
    data: {
      clientId: cliente.id,
      sessionId: sesion.id,
      conversationId: conversacion.id,
      priceListNumero: 2,
      ivaPorcentaje: 19,
      subtotal: 1_000_000,
      iva: 190_000,
      total: 1_190_000,
      enviadaA: [],
      envioEstado: 'ENVIADA',
      createdAt: new Date(hace2dias.getTime() + 10 * 60_000),
      items: {
        create: [
          {
            productId: productoId,
            referencia: 'SILLA TABLERO',
            descripcion: 'Silla de prueba',
            cantidad: 2,
            precioUnit: 500_000,
            motivoConfirmacion: 'AGOTADO',
          },
        ],
      },
    },
    select: { id: true, numero: true },
  });
  return { cliente, sesion, conversacion, cotizacion, productoId };
}

describe.skipIf(!conBd)('Tablero del Inicio (etapa 9, ADR-044)', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  it('las cifras salen de la BD, sin las sesiones de las evaluaciones', () =>
    conApp(prisma, async ({ enviar, bd }) => {
      const a = await sembrar(bd);
      // Una corrida del set dorado: no cuenta en nada.
      await sembrar(bd, { ipHash: 'evaluacion', nombre: 'CLIENTE DE EVALUACION' });
      const hoy = new Date(`${diaEnColombia(new Date())}T00:00:00Z`);
      await bd.dailyVisit.upsert({
        where: { dia: hoy },
        create: { dia: hoy, visitas: 5 },
        update: { visitas: 5 },
      });
      await bd.searchMiss.createMany({
        data: [
          { conversationId: a.conversacion.id, texto: 'silla gamer' },
          { conversationId: a.conversacion.id, texto: 'Silla Gamer' },
        ],
      });
      await bd.recommendation.create({
        data: { conversationId: a.conversacion.id, productId: a.productoId, motivo: 'tarjeta' },
      });
      await bd.emailSent.createMany({
        data: [
          { tipo: 'COTIZACION', destinatarios: 2, ok: true },
          { tipo: 'AVISO_ADMIN', destinatarios: 3, ok: false },
        ],
      });
      await bd.feedback.create({ data: { conversationId: a.conversacion.id, valor: 'UP' } });

      const { desde, hasta } = ultimos30();
      const respuesta = await enviar('GET', `/admin-api/tablero?desde=${desde}&hasta=${hasta}`);
      expect(respuesta.statusCode).toBe(200);
      const t = cuerpo<{
        cifras: { actual: Record<string, number | null> };
        embudo: Record<string, unknown>;
        demanda: {
          sinResultado: { texto: string; veces: number }[];
          noAtendida: { nombre: string; unidades: number }[];
          recomendadosYCotizados: { recomendado: number; cotizado: number }[];
        };
        correo: { periodoEnviados: number; fallidos: number; periodoPorTipo: object };
        atencion: { utilesPct: number; conversacionesPorConfirmar: number };
      }>(respuesta);
      expect(t.cifras.actual).toMatchObject({
        conversaciones: 1,
        cotizaciones: 1,
        valorSinIva: 1_000_000,
        ticketPromedio: 1_000_000,
        conversanYCotizanPct: 100,
      });
      expect(t.embudo).toMatchObject({
        identifican: 1,
        conversan: 1,
        agregan: 1,
        cotizan: 1,
        reciben: 1,
        mensajesHastaCotizar: 2,
      });
      expect(t.embudo['entran']).toBeGreaterThanOrEqual(5);
      // Las dos formas cuentan como una búsqueda (sin mayúsculas).
      expect(t.demanda.sinResultado).toHaveLength(1);
      expect(t.demanda.sinResultado[0]?.texto.toLowerCase()).toBe('silla gamer');
      expect(t.demanda.sinResultado[0]).toMatchObject({ veces: 2, conversaciones: 1 });
      expect(t.demanda.noAtendida).toMatchObject([{ nombre: 'SILLA TABLERO', unidades: 2 }]);
      expect(t.demanda.recomendadosYCotizados).toMatchObject([{ recomendado: 1, cotizado: 1 }]);
      expect(t.correo).toMatchObject({
        periodoEnviados: 2,
        fallidos: 1,
        periodoPorTipo: { COTIZACION: 2 },
      });
      expect(t.atencion).toMatchObject({ utilesPct: 100, conversacionesPorConfirmar: 1 });
      expect(cuerpo<{ paraLlamarHoy: number }>(respuesta).paraLlamarHoy).toBe(1);

      // Con el filtro de la lista 1, nada de esto cuenta.
      const lista1 = cuerpo<{ cifras: { actual: { cotizaciones: number } } }>(
        await enviar('GET', `/admin-api/tablero?desde=${desde}&hasta=${hasta}&lista=1`),
      );
      expect(lista1.cifras.actual.cotizaciones).toBe(0);
    }));

  it('las listas con nombres quedan en la auditoría, igual que el Excel', () =>
    conApp(prisma, async ({ enviar, reautenticar, bd }) => {
      const a = await sembrar(bd);
      await bd.contactClick.create({
        data: {
          clientId: a.cliente.id,
          conversationId: a.conversacion.id,
          valorCarrito: 800_000,
          lineasCarrito: 1,
        },
      });
      const { desde, hasta } = ultimos30();
      const respuesta = await enviar(
        'GET',
        `/admin-api/tablero/clientes?desde=${desde}&hasta=${hasta}&tipo=EMPRESA`,
      );
      expect(respuesta.statusCode).toBe(200);
      const c = cuerpo<{
        grupos: Record<string, number>;
        potenciales: {
          llamar: { cliente: { id: string; esPrueba: boolean }; numero: number }[];
          pidieronAsesor: { cliente: { id: string } | null; carritoSinIva: number }[];
        };
        mejores: { cliente: { id: string }; grupo: string }[];
      }>(respuesta);
      expect(c.potenciales.llamar).toMatchObject([
        { cliente: { id: a.cliente.id }, numero: a.cotizacion.numero },
      ]);
      expect(c.potenciales.pidieronAsesor).toMatchObject([
        { cliente: { id: a.cliente.id }, carritoSinIva: 800_000 },
      ]);
      expect(c.mejores.find((m) => m.cliente.id === a.cliente.id)?.grupo).toBe('NUEVO');
      expect(c.potenciales.llamar[0]?.cliente.esPrueba).toBe(true);
      expect(c.grupos['NUEVO']).toBeGreaterThanOrEqual(1);

      // El Excel lo trae todo de una vez: pide confirmar la identidad.
      const rutaExcel = `/admin-api/tablero/excel?desde=${desde}&hasta=${hasta}`;
      expect((await enviar('GET', rutaExcel)).statusCode).toBe(403);
      await reautenticar();
      const excel = await enviar('GET', rutaExcel);
      expect(excel.statusCode).toBe(200);
      expect(excel.headers['cache-control']).toContain('no-store');
      expect(excel.headers['content-type']).toContain('spreadsheetml');
      // Un .xlsx es un ZIP: empieza con «PK». Las hojas las prueba `@interoffice/importacion`.
      expect(excel.rawPayload.subarray(0, 2).toString()).toBe('PK');
      expect(excel.headers['content-disposition']).toBe(
        `attachment; filename="tablero-${desde}-a-${hasta}.xlsx"`,
      );

      const auditoria = await bd.auditLog.findMany({
        where: { accion: { in: ['tablero.clientes_consultados', 'tablero.descargado'] } },
        select: { accion: true, despues: true },
        orderBy: { createdAt: 'asc' },
      });
      expect(auditoria).toEqual([
        {
          accion: 'tablero.clientes_consultados',
          despues: { desde, hasta, lista: null, tipo: 'EMPRESA', dias: 30 },
        },
        {
          accion: 'tablero.descargado',
          despues: { desde, hasta, lista: null, tipo: null, dias: 30 },
        },
      ]);
    }));

  it('sin el riesgo asumido, solo salen con nombre quienes aceptaron la autorización nueva', () =>
    conApp(prisma, async ({ app, enviar, bd }) => {
      const sin = await sembrar(bd, { nombre: 'SIN AUTORIZACION NUEVA', seguimiento: null });
      const con = await sembrar(bd, { nombre: 'CON AUTORIZACION NUEVA', seguimiento: 'v-prueba' });
      await bd.contactClick.create({
        data: {
          clientId: sin.cliente.id,
          conversationId: sin.conversacion.id,
          valorCarrito: 5,
          lineasCarrito: 1,
        },
      });
      const servicio = app.get(TableroService);
      const antes = servicio.seguimiento;
      servicio.seguimiento = { riesgoAsumido: false };
      try {
        const { desde, hasta } = ultimos30();
        const c = cuerpo<{
          potenciales: {
            llamar: { cliente: { id: string } }[];
            pidieronAsesor: { cliente: { id: string } | null; conversacionId: string | null }[];
          };
          mejores: { cliente: { id: string } }[];
        }>(await enviar('GET', `/admin-api/tablero/clientes?desde=${desde}&hasta=${hasta}`));
        const ids = (filas: { cliente: { id: string } | null }[]) =>
          filas.map((f) => f.cliente?.id);
        expect(ids(c.potenciales.llamar)).toContain(con.cliente.id);
        expect(ids(c.potenciales.llamar)).not.toContain(sin.cliente.id);
        expect(ids(c.mejores)).not.toContain(sin.cliente.id);
        // El clic se cuenta, pero sin nombre ni conversación.
        expect(c.potenciales.pidieronAsesor).toEqual([
          expect.objectContaining({ cliente: null, conversacionId: null }),
        ]);
      } finally {
        servicio.seguimiento = antes;
      }
    }));

  it('el periodo va en días de Bogotá: las 11:30 p. m. cuentan en ese día', () =>
    conApp(prisma, async ({ enviar, bd }) => {
      const a = await sembrar(bd);
      // 10 de noviembre a las 11:30 p. m. de Bogotá (ya 11 en UTC) y 12:30 a. m. del 11.
      await bd.quote.update({
        where: { id: a.cotizacion.id },
        data: { createdAt: new Date('2026-11-11T04:30:00Z') },
      });
      const otra = await sembrar(bd);
      await bd.quote.update({
        where: { id: otra.cotizacion.id },
        data: { createdAt: new Date('2026-11-11T05:30:00Z') },
      });
      const t = cuerpo<{ cifras: { actual: { cotizaciones: number } } }>(
        await enviar('GET', '/admin-api/tablero?desde=2026-11-10&hasta=2026-11-10'),
      );
      expect(t.cifras.actual.cotizaciones).toBe(1);
    }));

  it('el correo de hoy usa la cuenta del sistema si Brevo no descontó los envíos', () =>
    conApp(prisma, async ({ enviar, bd }) => {
      const hoy = cuerpo<{ hoy: string }>(await enviar('GET', '/admin-api/tablero')).hoy;
      const dia = new Date(`${hoy}T00:00:00Z`);
      await bd.emailQuota.upsert({
        where: { dia },
        create: { dia, restantes: 300, cupo: 300, leidoAt: new Date() },
        update: { restantes: 300, cupo: 300, leidoAt: new Date() },
      });
      await bd.emailSent.createMany({
        data: [
          { tipo: 'COTIZACION', destinatarios: 1, ok: true },
          { tipo: 'COTIZACION', destinatarios: 1, ok: true },
        ],
      });
      const c = cuerpo<{
        correo: { hoyEnviados: number; hoy: { usados: number; restantes: number; segun: string } };
      }>(await enviar('GET', '/admin-api/tablero')).correo;
      expect(c.hoyEnviados).toBeGreaterThanOrEqual(2);
      expect(c.hoy).toMatchObject({
        usados: c.hoyEnviados,
        restantes: 300 - c.hoyEnviados,
        segun: 'SISTEMA',
      });
    }));

  it('pide la sesión del admin y un periodo válido', () =>
    conApp(prisma, async ({ app, enviar }) => {
      for (const ruta of ['', '/clientes', '/excel']) {
        const sinSesion = await app.inject({ method: 'GET', url: `/admin-api/tablero${ruta}` });
        expect(sinSesion.statusCode).toBe(401);
      }
      expect((await enviar('GET', '/admin-api/tablero')).statusCode).toBe(200);
      const futuro = await enviar('GET', '/admin-api/tablero?desde=2999-01-01&hasta=2999-01-02');
      expect(futuro.statusCode).toBe(400);
      expect((await enviar('GET', '/admin-api/tablero?lista=3')).statusCode).toBe(200);
      expect((await enviar('GET', '/admin-api/tablero?lista=0')).statusCode).toBe(400);
      expect((await enviar('GET', '/admin-api/tablero?otra=1')).statusCode).toBe(400);
    }));
});
