import { afterAll, describe, expect, it } from 'vitest';
import type { ClientePrisma } from '@interoffice/db';
import { clientePruebas, conApp, conBd, cuerpo, TOPE_E2E } from '../pruebas/app-bd.prueba.js';

/**
 * Tablero de gasto de punta a punta (tarea 4.5). La hora se fija en un mes futuro para no
 * mezclarse con otros datos de la BD: 15 de mayo de 2031, 10 a. m. de Colombia.
 */
const AHORA = new Date('2031-05-15T15:00:00Z');
const RAPIDO = {
  ahora: () => AHORA,
  intervaloMs: 10,
  refrescoMs: 60_000,
  latidoMs: 60_000,
  duracionMaxMs: 300,
};

/** Una clave falsa con la forma válida: la prueba no llama al proveedor. */
const CLAVE = `sk-prueba-${'g'.repeat(30)}GS01`;

interface Resumen {
  dia: string;
  mes: string;
  hoy: { costoUsd: number; llamadas: number; tokensIn: number; tokensOut: number };
  totalMes: { costoUsd: number; llamadas: number };
  proyeccionMesUsd: number | null;
  porAgente: { agente: string; hoyUsd: number; mes: { costoUsd: number; llamadas: number } }[];
  porModelo: { proveedor: string; modelo: string; costoUsd: number }[];
  conversaciones: {
    cantidad: number;
    promedioUsd: number | null;
    sinConversacionUsd: number;
    mayores: { id: string; costoUsd: number; llamadas: number; inicio: string | null }[];
  };
  presupuesto: null | {
    topeMensualUsd: number;
    alertasPct: number[];
    accionAlTope: string;
    economico: { proveedor: string; modelo: string } | null;
    problemaEconomico: string | null;
    usadoPct: number;
    alertasAlcanzadas: number[];
    topeAlcanzado: boolean;
  };
}

async function sembrarGasto(bd: ClientePrisma) {
  const [a, b] = await Promise.all(
    [0, 1].map(() =>
      bd.conversation.create({
        data: { priceListNumero: 1, createdAt: new Date('2031-05-03T12:00:00Z') },
        select: { id: true },
      }),
    ),
  );
  const evento = (
    agente: 'ASESOR' | 'GUARDIAN' | 'EVALUADOR',
    costoUsd: number,
    fecha: string,
    conversationId: string | null,
  ) => ({
    agente,
    proveedor: 'OPENAI' as const,
    modelo: agente === 'ASESOR' ? 'gpt-prueba' : 'gpt-prueba-mini',
    tokensIn: 1000,
    tokensOut: 200,
    costoUsd,
    conversationId,
    createdAt: new Date(fecha),
  });
  await bd.usageEvent.createMany({
    data: [
      // Hoy (15 de mayo en Colombia): 0,5 + 0,25 + 0,05.
      evento('ASESOR', 0.5, '2031-05-15T14:00:00Z', a!.id),
      evento('GUARDIAN', 0.25, '2031-05-15T05:00:00Z', a!.id),
      evento('EVALUADOR', 0.05, '2031-05-16T04:59:59Z', null),
      // Ayer a las 11:59 p. m. de Colombia (ya 15 en UTC): mes, no hoy.
      evento('ASESOR', 2, '2031-05-15T04:59:59Z', b!.id),
      // Abril en Colombia (1 de mayo en UTC): fuera del mes.
      evento('ASESOR', 100, '2031-05-01T04:00:00Z', b!.id),
    ],
  });
  return { a: a!.id, b: b!.id };
}

describe.skipIf(!conBd)('Tablero de gasto contra la BD', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  it('suma hoy y el mes en la hora de Colombia, por agente, modelo y conversación', async () => {
    await conApp(
      prisma,
      async ({ enviar, bd }) => {
        const { a, b } = await sembrarGasto(bd);
        const respuesta = await enviar('GET', '/admin-api/ia/gasto');
        expect(respuesta.statusCode).toBe(200);
        expect(respuesta.headers['cache-control']).toBe('no-store');
        const r = cuerpo<Resumen>(respuesta);
        expect(r.dia).toBe('2031-05-15');
        expect(r.mes).toBe('2031-05');
        expect(r.hoy).toEqual({ costoUsd: 0.8, llamadas: 3, tokensIn: 3000, tokensOut: 600 });
        expect(r.totalMes).toMatchObject({ costoUsd: 2.8, llamadas: 4 });
        // 14 días y 10 horas de 31: 2,8 / (14,4167 / 31).
        expect(r.proyeccionMesUsd).toBeCloseTo(6.0208, 3);
        const asesor = r.porAgente.find((x) => x.agente === 'ASESOR');
        expect(asesor).toMatchObject({ hoyUsd: 0.5, mes: { costoUsd: 2.5, llamadas: 2 } });
        expect(r.porAgente).toHaveLength(6);
        expect(r.porAgente.find((x) => x.agente === 'COTIZADOR')?.mes.costoUsd).toBe(0);
        expect(r.porModelo[0]).toMatchObject({ modelo: 'gpt-prueba', costoUsd: 2.5 });
        expect(r.conversaciones).toMatchObject({
          cantidad: 2,
          promedioUsd: 1.375,
          sinConversacionUsd: 0.05,
        });
        expect(r.conversaciones.mayores.map((m) => [m.id, m.costoUsd])).toEqual([
          [b, 2],
          [a, 0.75],
        ]);
        expect(r.conversaciones.mayores[0]?.inicio).toBe('2031-05-03T12:00:00.000Z');
        expect(r.presupuesto).toBeNull();
      },
      { gasto: RAPIDO },
    );
  });

  it('guarda el presupuesto con reautenticación, lo audita y calcula las alertas', async () => {
    await conApp(
      prisma,
      async ({ enviar, reautenticar, bd }) => {
        await sembrarGasto(bd);
        // La BD de desarrollo puede traer auditoría de pruebas a mano: solo cuenta la de esta.
        const previas = (
          await bd.auditLog.findMany({ where: { entidad: 'BudgetConfig' }, select: { id: true } })
        ).map((f) => f.id);
        const datos = { topeMensualUsd: 3.5, alertasPct: [100, 50, 80], accionAlTope: 'DEGRADAR' };
        const sinReauth = await enviar('PUT', '/admin-api/ia/gasto/presupuesto', datos);
        expect(sinReauth.statusCode).toBe(403);
        expect(cuerpo(sinReauth)).toMatchObject({ error: 'reautenticacion_requerida' });
        await reautenticar();

        const invalidos = [
          { ...datos, topeMensualUsd: 0 },
          { ...datos, topeMensualUsd: 1.005 },
          { ...datos, topeMensualUsd: 100_001 },
          { ...datos, alertasPct: [] },
          { ...datos, alertasPct: [50, 50] },
          { ...datos, alertasPct: [0] },
          { ...datos, alertasPct: [10, 20, 30, 40, 50, 60] },
          { ...datos, accionAlTope: 'APAGAR' },
          { ...datos, extra: 1 },
        ];
        for (const invalido of invalidos) {
          const r = await enviar('PUT', '/admin-api/ia/gasto/presupuesto', invalido);
          expect(r.statusCode, JSON.stringify(invalido)).toBe(400);
        }

        const creado = await enviar('PUT', '/admin-api/ia/gasto/presupuesto', datos);
        expect(creado.statusCode).toBe(200);
        expect(cuerpo(creado)).toMatchObject({ topeMensualUsd: 3.5, alertasPct: [50, 80, 100] });
        const r = cuerpo<Resumen>(await enviar('GET', '/admin-api/ia/gasto'));
        expect(r.presupuesto).toMatchObject({
          topeMensualUsd: 3.5,
          accionAlTope: 'DEGRADAR',
          usadoPct: 80,
          alertasAlcanzadas: [50, 80],
          topeAlcanzado: false,
        });

        const cambio = await enviar('PUT', '/admin-api/ia/gasto/presupuesto', {
          ...datos,
          topeMensualUsd: 2,
          accionAlTope: 'BLOQUEAR',
        });
        expect(cambio.statusCode).toBe(200);
        const auditoria = await bd.auditLog.findMany({
          where: { entidad: 'BudgetConfig', id: { notIn: previas } },
          // En una transacción `now()` es el mismo: el id (UUIDv7) da el orden.
          orderBy: { id: 'asc' },
        });
        expect(auditoria.map((f) => f.accion)).toEqual([
          'presupuesto_ia.creado',
          'presupuesto_ia.cambiado',
        ]);
        // Solo lo que cambió: las alertas siguen iguales.
        expect(auditoria[1]?.antes).toEqual({ topeMensualUsd: '3.5', accionAlTope: 'DEGRADAR' });
        expect(auditoria[0]?.despues).toMatchObject({ alertasPct: '50,80,100' });
        expect(auditoria[1]?.despues).toMatchObject({
          topeMensualUsd: '2',
          accionAlTope: 'BLOQUEAR',
        });
        const tras = cuerpo<Resumen>(await enviar('GET', '/admin-api/ia/gasto'));
        expect(tras.presupuesto?.alertasAlcanzadas).toEqual([50, 80, 100]);
        expect(tras.presupuesto?.topeAlcanzado).toBe(true);
      },
      { gasto: RAPIDO },
    );
  });

  it('guarda el modelo económico del tope: queda si no viene y se quita con null', async () => {
    await conApp(
      prisma,
      async ({ enviar, reautenticar, bd }) => {
        const previas = (
          await bd.auditLog.findMany({ where: { entidad: 'BudgetConfig' }, select: { id: true } })
        ).map((f) => f.id);
        await reautenticar();
        const ruta = '/admin-api/ia/gasto/presupuesto';
        const datos = { topeMensualUsd: 10, alertasPct: [80], accionAlTope: 'DEGRADAR' };
        const economico = { proveedor: 'OPENAI', modelo: 'gpt-economico' };
        for (const invalido of [
          { proveedor: 'OPENAI', modelo: 'con espacio' },
          { proveedor: 'OTRO', modelo: 'gpt' },
          { proveedor: 'OPENAI', modelo: 'gpt', extra: 1 },
        ]) {
          const r = await enviar('PUT', ruta, { ...datos, economico: invalido });
          expect(r.statusCode, JSON.stringify(invalido)).toBe(400);
        }

        // Sin clave activa del proveedor ni precio vigente, el modelo económico no se acepta.
        await bd.aIProviderConfig.updateMany({
          where: { proveedor: 'OPENAI' },
          data: { activo: false },
        });
        const sinClave = await enviar('PUT', ruta, { ...datos, economico });
        expect(sinClave.statusCode).toBe(400);
        expect(cuerpo<{ error: string; detalles: unknown }>(sinClave)).toMatchObject({
          error: 'economico_no_usable',
          detalles: [{ campo: 'economico' }],
        });
        expect(
          (await enviar('POST', '/admin-api/ia/claves', { proveedor: 'OPENAI', clave: CLAVE }))
            .statusCode,
        ).toBe(201);
        const sinPrecio = await enviar('PUT', ruta, { ...datos, economico });
        expect(sinPrecio.statusCode).toBe(400);
        expect(cuerpo<{ mensaje: string }>(sinPrecio).mensaje).toContain('precio');
        // Un precio que todavía no rige tampoco sirve.
        await bd.modelPricing.create({
          data: {
            proveedor: 'OPENAI',
            modelo: economico.modelo,
            usdPorMTokIn: 0.1,
            usdPorMTokOut: 0.4,
            vigenteDesde: new Date('2099-01-01T00:00:00Z'),
          },
        });
        expect((await enviar('PUT', ruta, { ...datos, economico })).statusCode).toBe(400);
        await bd.modelPricing.create({
          data: {
            proveedor: 'OPENAI',
            modelo: economico.modelo,
            usdPorMTokIn: 0.1,
            usdPorMTokOut: 0.4,
            vigenteDesde: new Date('2026-01-01T00:00:00Z'),
          },
        });

        expect((await enviar('PUT', ruta, { ...datos, economico })).statusCode).toBe(200);
        const presupuesto = async () =>
          cuerpo<Resumen>(await enviar('GET', '/admin-api/ia/gasto')).presupuesto;
        const leer = async () => (await presupuesto())?.economico;
        expect(await leer()).toEqual(economico);
        expect((await presupuesto())?.problemaEconomico).toBeNull();
        // Sin el campo, queda el que había.
        expect((await enviar('PUT', ruta, { ...datos, topeMensualUsd: 12 })).statusCode).toBe(200);
        expect(await leer()).toEqual(economico);
        expect((await enviar('PUT', ruta, { ...datos, economico: null })).statusCode).toBe(200);
        expect(await leer()).toBeNull();

        const auditoria = await bd.auditLog.findMany({
          where: { entidad: 'BudgetConfig', id: { notIn: previas } },
          orderBy: { id: 'asc' },
        });
        expect(auditoria).toHaveLength(3);
        expect(auditoria[0]?.despues).toMatchObject({ economico: 'OPENAI:gpt-economico' });
        expect(auditoria[1]?.despues).not.toHaveProperty('economico');
        expect(auditoria[2]?.antes).toMatchObject({ economico: 'OPENAI:gpt-economico' });
        expect(auditoria[2]?.despues).toMatchObject({ economico: null });
      },
      { gasto: RAPIDO },
    );
  });

  it('el flujo manda el resumen como SSE y se cierra para renovarse', async () => {
    await conApp(
      prisma,
      async ({ enviar, bd, adminId }) => {
        await sembrarGasto(bd);
        // Hace 5 minutos que el admin no hace nada: ni abrir el flujo ni sus ciclos lo cambian.
        const quieta = new Date(Date.now() - 5 * 60_000);
        await bd.adminSession.updateMany({ where: { adminId }, data: { lastSeenAt: quieta } });
        const flujo = await enviar('GET', '/admin-api/ia/gasto/flujo');
        expect(flujo.statusCode).toBe(200);
        expect(flujo.headers['content-type']).toBe('text/event-stream; charset=utf-8');
        expect(flujo.headers['cache-control']).toBe('no-store, no-transform');
        expect(flujo.headers['x-content-type-options']).toBe('nosniff');
        expect(flujo.body.startsWith('retry: 5000\n\n')).toBe(true);
        const eventos = [...flujo.body.matchAll(/event: (\w+)\ndata: (.*)\n\n/g)];
        // Sin gasto nuevo, el resumen se manda una sola vez.
        expect(eventos.filter((e) => e[1] === 'resumen')).toHaveLength(1);
        const resumen = JSON.parse(eventos[0]![2]!) as Resumen;
        expect(resumen.totalMes.costoUsd).toBe(2.8);
        expect(eventos.at(-1)?.[1]).toBe('fin');
        expect(JSON.parse(eventos.at(-1)![2]!)).toEqual({ motivo: 'renovar' });
        // No cuenta como actividad: la sesión no se toca.
        const sesiones = await bd.adminSession.findMany({
          where: { adminId },
          select: { lastSeenAt: true },
        });
        expect(sesiones.map((s) => s.lastSeenAt.getTime())).toEqual(
          sesiones.map(() => quieta.getTime()),
        );
        // Una lectura normal sí cuenta (la regla general no cambió).
        await enviar('GET', '/admin-api/ia/gasto');
        const tocada = await bd.adminSession.findFirstOrThrow({
          where: { adminId },
          orderBy: { lastSeenAt: 'desc' },
          select: { lastSeenAt: true },
        });
        expect(tocada.lastSeenAt.getTime()).toBeGreaterThan(quieta.getTime());
      },
      { gasto: RAPIDO },
    );
  });

  it('el flujo manda otro resumen cuando hay gasto nuevo', async () => {
    await conApp(
      prisma,
      async ({ enviar, bd }) => {
        const pedido = enviar('GET', '/admin-api/ia/gasto/flujo');
        await new Promise((listo) => setTimeout(listo, 80));
        await bd.usageEvent.create({
          data: {
            agente: 'ASESOR',
            proveedor: 'OPENAI',
            modelo: 'gpt-prueba',
            tokensIn: 1,
            tokensOut: 1,
            costoUsd: 0.125,
            createdAt: new Date('2031-05-15T14:30:00Z'),
          },
        });
        const flujo = await pedido;
        const resumenes = [...flujo.body.matchAll(/event: resumen\ndata: (.*)\n\n/g)].map(
          (e) => JSON.parse(e[1]!) as Resumen,
        );
        expect(resumenes.length).toBeGreaterThanOrEqual(2);
        expect(resumenes[0]?.hoy.costoUsd).toBe(0);
        expect(resumenes.at(-1)?.hoy.costoUsd).toBe(0.125);
      },
      { gasto: { ...RAPIDO, duracionMaxMs: 600 } },
    );
  });

  it('el flujo se cierra cuando la sesión se revoca, y limita las pestañas', async () => {
    await conApp(
      prisma,
      async ({ enviar, bd, adminId }) => {
        const pedido = enviar('GET', '/admin-api/ia/gasto/flujo');
        await new Promise((listo) => setTimeout(listo, 60));
        // Con el cupo de 1 por sesión, otra pestaña recibe 429.
        const otra = await enviar('GET', '/admin-api/ia/gasto/flujo');
        expect(otra.statusCode).toBe(429);
        expect(cuerpo(otra)).toMatchObject({ error: 'demasiados_flujos' });
        await bd.adminSession.updateMany({ where: { adminId }, data: { revokedAt: new Date() } });
        const flujo = await pedido;
        expect(flujo.body).toContain('event: fin\ndata: {"motivo":"sesion"}');
        // Sin sesión, ni siquiera abre.
        const despues = await enviar('GET', '/admin-api/ia/gasto/flujo');
        expect(despues.statusCode).toBe(401);
      },
      { gasto: { ...RAPIDO, duracionMaxMs: 10_000, maxPorSesion: 1 } },
    );
  });

  it('no abre el flujo desde otro sitio', async () => {
    await conApp(
      prisma,
      async ({ enviar }) => {
        const ajeno = await enviar('GET', '/admin-api/ia/gasto/flujo', undefined, {
          'sec-fetch-site': 'cross-site',
        });
        expect(ajeno.statusCode).toBe(403);
      },
      { gasto: RAPIDO },
    );
  });
});
