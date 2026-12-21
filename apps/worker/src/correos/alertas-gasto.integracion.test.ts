import { crearClientePrisma, type ClientePrisma } from '@interoffice/db';
import { afterAll, describe, expect, it } from 'vitest';
import { conPuntosDeGuardado } from '../pruebas/puntos-de-guardado.prueba.js';
import { revisarAlertasDeGasto, type AvisoAdmin, type EnviadorAvisos } from './alertas-gasto.js';

/**
 * Las alertas del gasto contra PostgreSQL real (PRUEBAS_BD=1). Cada prueba corre en una
 * transacción que se deshace, en un mes futuro sin gasto real.
 */
const conBd = process.env['PRUEBAS_BD'] === '1' && !!process.env['DATABASE_URL'];

class Deshacer extends Error {}

/** El 15 de marzo de 2031 a mediodía en Colombia. */
const AHORA = new Date('2031-03-15T17:00:00Z');

function enviadorDePrueba() {
  const enviados: AvisoAdmin[] = [];
  let caido = false;
  const enviador: EnviadorAvisos = {
    enviar: (aviso) => {
      if (caido) return Promise.reject(new Error('SMTP caído'));
      enviados.push(aviso);
      return Promise.resolve();
    },
  };
  return { enviador, enviados, caer: (valor: boolean) => (caido = valor) };
}

async function preparar(
  bd: ClientePrisma,
  {
    tope = 50,
    alertasPct = [50, 80],
    accion = 'BLOQUEAR',
    economico = null,
  }: {
    tope?: number;
    alertasPct?: number[];
    accion?: 'BLOQUEAR' | 'DEGRADAR';
    economico?: { proveedor: 'OPENAI'; modelo: string } | null;
  } = {},
) {
  await bd.budgetAlert.deleteMany({});
  await bd.adminUser.updateMany({ data: { activo: false } });
  for (const email of ['b@prueba.test', 'a@prueba.test']) {
    await bd.adminUser.create({ data: { email, nombre: 'Prueba', passwordHash: 'x' } });
  }
  await bd.adminUser.create({
    data: { email: 'inactivo@prueba.test', nombre: 'Prueba', passwordHash: 'x', activo: false },
  });
  const datos = {
    topeMensualUsd: tope,
    alertasPct,
    accionAlTope: accion,
    proveedorEconomico: economico?.proveedor ?? null,
    modeloEconomico: economico?.modelo ?? null,
  };
  await bd.budgetConfig.upsert({ where: { id: 1 }, create: { id: 1, ...datos }, update: datos });
}

function gastar(bd: ClientePrisma, costoUsd: number, createdAt = AHORA) {
  return bd.usageEvent.create({
    data: {
      agente: 'ASESOR',
      proveedor: 'OPENAI',
      modelo: 'modelo-de-prueba',
      tokensIn: 1,
      tokensOut: 1,
      costoUsd,
      createdAt,
    },
  });
}

describe.skipIf(!conBd)('alertas del gasto contra la BD', { timeout: 30_000 }, () => {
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

  it('sin umbral alcanzado no guarda ni envía nada', () =>
    enTransaccion(async (bd) => {
      await preparar(bd);
      await gastar(bd, 24.99);
      const { enviador, enviados } = enviadorDePrueba();
      expect(await revisarAlertasDeGasto(bd, enviador, AHORA)).toEqual({
        estado: 'AL_DIA',
        nuevas: 0,
      });
      expect(enviados).toHaveLength(0);
    }));

  it('avisa una sola vez por umbral a los admins activos, y luego el siguiente', () =>
    enTransaccion(async (bd) => {
      await preparar(bd);
      await gastar(bd, 25);
      const { enviador, enviados } = enviadorDePrueba();
      expect(await revisarAlertasDeGasto(bd, enviador, AHORA)).toEqual({
        estado: 'ENVIADAS',
        enviadas: 1,
      });
      expect(enviados).toHaveLength(1);
      expect(enviados[0]?.para).toEqual(['a@prueba.test', 'b@prueba.test']);
      expect(enviados[0]?.asunto).toBe('Gasto de la IA: 50 % del tope de marzo de 2031');
      expect(enviados[0]?.texto).toContain('US$ 25,00 de US$ 50,00');

      // La siguiente vuelta no repite el aviso.
      expect(await revisarAlertasDeGasto(bd, enviador, AHORA)).toEqual({
        estado: 'AL_DIA',
        nuevas: 0,
      });
      await gastar(bd, 15);
      await revisarAlertasDeGasto(bd, enviador, AHORA);
      expect(enviados).toHaveLength(2);
      expect(enviados[1]?.asunto).toBe('Gasto de la IA: 80 % del tope de marzo de 2031');
      expect(enviados[1]?.texto).not.toContain('50 %');
    }));

  it('también va a los destinatarios de Configuración, aunque no haya admins (ADR-050)', () =>
    enTransaccion(async (bd) => {
      await preparar(bd);
      const valor = { para: ['gerencia@prueba.test'], cc: [], cco: [] };
      await bd.ajuste.upsert({
        where: { clave: 'destinos.alerta_gasto' },
        create: { clave: 'destinos.alerta_gasto', valor },
        update: { valor },
      });
      await gastar(bd, 25);
      const { enviador, enviados } = enviadorDePrueba();
      await revisarAlertasDeGasto(bd, enviador, AHORA);
      expect(enviados[0]?.para).toEqual(['a@prueba.test', 'b@prueba.test']);
      expect(enviados[0]?.agregados).toEqual(valor);
      await bd.adminUser.updateMany({ data: { activo: false } });
      await gastar(bd, 15);
      expect(await revisarAlertasDeGasto(bd, enviador, AHORA)).toMatchObject({
        estado: 'ENVIADAS',
      });
      expect(enviados[1]?.para).toEqual([]);
    }));

  it('el tope siempre avisa, aunque no esté entre las alertas, con lo que hace la IA', () =>
    enTransaccion(async (bd) => {
      await preparar(bd, { alertasPct: [80], accion: 'BLOQUEAR' });
      await gastar(bd, 50);
      const { enviador, enviados } = enviadorDePrueba();
      expect(await revisarAlertasDeGasto(bd, enviador, AHORA)).toEqual({
        estado: 'ENVIADAS',
        enviadas: 2,
      });
      expect(enviados[0]?.asunto).toBe('Gasto de la IA: se alcanzó el tope de marzo de 2031');
      expect(enviados[0]?.texto).toContain('la IA está detenida');
      const alertas = await bd.budgetAlert.findMany({ orderBy: { pct: 'asc' } });
      expect(alertas.map((a) => [a.mes, a.pct])).toEqual([
        ['2031-03', 80],
        ['2031-03', 100],
      ]);
    }));

  it('si el correo falla, las alertas quedan pendientes y salen en la siguiente vuelta', () =>
    enTransaccion(async (bd) => {
      await preparar(bd);
      await gastar(bd, 40);
      const { enviador, enviados, caer } = enviadorDePrueba();
      caer(true);
      await expect(revisarAlertasDeGasto(bd, enviador, AHORA)).rejects.toThrow('SMTP caído');
      expect(await bd.budgetAlert.count({ where: { enviadaAt: null } })).toBe(2);
      caer(false);
      expect(await revisarAlertasDeGasto(bd, enviador, AHORA)).toEqual({
        estado: 'ENVIADAS',
        enviadas: 2,
      });
      expect(enviados).toHaveLength(1);
    }));

  it('el gasto es el del mes de Colombia: el del mes anterior no cuenta', () =>
    enTransaccion(async (bd) => {
      await preparar(bd);
      // 1 de marzo a las 4:59 UTC: todavía es febrero en Colombia.
      await gastar(bd, 40, new Date('2031-03-01T04:59:59Z'));
      await gastar(bd, 10, new Date('2031-03-01T05:00:00Z'));
      const { enviador, enviados } = enviadorDePrueba();
      expect(await revisarAlertasDeGasto(bd, enviador, AHORA)).toEqual({
        estado: 'AL_DIA',
        nuevas: 0,
      });
      expect(enviados).toHaveLength(0);
    }));

  it('sin admins activos, guarda las alertas y no envía', () =>
    enTransaccion(async (bd) => {
      await preparar(bd);
      await bd.adminUser.updateMany({ data: { activo: false } });
      await gastar(bd, 30);
      const { enviador, enviados } = enviadorDePrueba();
      expect(await revisarAlertasDeGasto(bd, enviador, AHORA)).toEqual({
        estado: 'SIN_DESTINATARIOS',
        pendientes: 1,
      });
      expect(enviados).toHaveLength(0);
    }));

  it('si el admin cambia el tope, los umbrales del tope nuevo avisan otra vez', () =>
    enTransaccion(async (bd) => {
      await preparar(bd);
      await gastar(bd, 30);
      const { enviador, enviados } = enviadorDePrueba();
      await revisarAlertasDeGasto(bd, enviador, AHORA);
      expect(enviados.map((e) => e.asunto)).toEqual([
        'Gasto de la IA: 50 % del tope de marzo de 2031',
      ]);
      await bd.budgetConfig.update({ where: { id: 1 }, data: { topeMensualUsd: 60 } });
      expect(await revisarAlertasDeGasto(bd, enviador, AHORA)).toEqual({
        estado: 'ENVIADAS',
        enviadas: 1,
      });
      expect(enviados[1]?.texto).toContain('50 % del tope (US$ 30,00 de US$ 60,00)');
    }));

  it('con DEGRADAR y modelo económico: el tope avisa que sigue, el techo que se detuvo', () =>
    enTransaccion(async (bd) => {
      await preparar(bd, {
        alertasPct: [80],
        accion: 'DEGRADAR',
        economico: { proveedor: 'OPENAI', modelo: 'modelo-economico' },
      });
      await gastar(bd, 50);
      const { enviador, enviados } = enviadorDePrueba();
      await revisarAlertasDeGasto(bd, enviador, AHORA);
      expect(enviados[0]?.asunto).toBe('Gasto de la IA: se alcanzó el tope de marzo de 2031');
      expect(enviados[0]?.texto).toContain(
        'la IA usa el modelo económico (OPENAI/modelo-economico)',
      );
      expect(enviados[0]?.texto).not.toContain('detenida');

      await gastar(bd, 50);
      expect(await revisarAlertasDeGasto(bd, enviador, AHORA)).toEqual({
        estado: 'ENVIADAS',
        enviadas: 1,
      });
      expect(enviados[1]?.asunto).toBe('Gasto de la IA: llegó a 2 veces el tope de marzo de 2031');
      expect(enviados[1]?.texto).toContain('la IA está detenida');
    }));

  it('con DEGRADAR sin modelo económico, el tope avisa que la IA se detuvo', () =>
    enTransaccion(async (bd) => {
      await preparar(bd, { alertasPct: [80], accion: 'DEGRADAR' });
      await gastar(bd, 50);
      const { enviador, enviados } = enviadorDePrueba();
      await revisarAlertasDeGasto(bd, enviador, AHORA);
      expect(enviados[0]?.texto).toContain(
        'sin un modelo económico configurado, la IA está detenida',
      );
    }));

  it('con BLOQUEAR no hay umbral de techo', () =>
    enTransaccion(async (bd) => {
      await preparar(bd, { alertasPct: [80] });
      await gastar(bd, 120);
      const { enviador } = enviadorDePrueba();
      await revisarAlertasDeGasto(bd, enviador, AHORA);
      const alertas = await bd.budgetAlert.findMany({ orderBy: { pct: 'asc' } });
      expect(alertas.map((a) => a.pct)).toEqual([80, 100]);
    }));

  it('al empezar el mes revisa el gasto de los últimos minutos del anterior', () =>
    enTransaccion(async (bd) => {
      await preparar(bd);
      // El 31 de marzo a las 23:55 en Colombia, después de la última vuelta de marzo.
      await gastar(bd, 50, new Date('2031-04-01T04:55:00Z'));
      const { enviador, enviados } = enviadorDePrueba();
      // El 1 de abril a las 00:05 en Colombia.
      const abril = new Date('2031-04-01T05:05:00Z');
      expect(await revisarAlertasDeGasto(bd, enviador, abril)).toEqual({
        estado: 'ENVIADAS',
        enviadas: 3,
      });
      expect(enviados[0]?.asunto).toBe('Gasto de la IA: se alcanzó el tope de marzo de 2031');
      // Es un aviso de marzo: no dice que la IA esté detenida en abril.
      expect(enviados[0]?.texto).not.toContain('detenida');
      // Pasados los 15 minutos ya no se mira marzo.
      await bd.budgetAlert.deleteMany({});
      expect(await revisarAlertasDeGasto(bd, enviador, new Date('2031-04-01T05:20:00Z'))).toEqual({
        estado: 'AL_DIA',
        nuevas: 0,
      });
    }));

  it('un tope de un mes anterior que no salió se avisa sin decir lo de hoy', () =>
    enTransaccion(async (bd) => {
      await preparar(bd);
      await bd.budgetAlert.create({
        data: { mes: '2031-02', pct: 100, gastoUsd: 50, topeUsd: 50 },
      });
      await gastar(bd, 25);
      const { enviador, enviados } = enviadorDePrueba();
      expect(await revisarAlertasDeGasto(bd, enviador, AHORA)).toEqual({
        estado: 'ENVIADAS',
        enviadas: 2,
      });
      expect(enviados[0]?.asunto).toBe('Gasto de la IA: se alcanzó el tope de febrero de 2031');
      expect(enviados[0]?.texto).toContain('- febrero de 2031: 100 % del tope');
      expect(enviados[0]?.texto).toContain('- marzo de 2031: 50 % del tope');
      expect(enviados[0]?.texto).toContain('Al llegar al tope, la IA se detiene.');
    }));

  it('la BD rechaza un mes o un porcentaje fuera de forma', () =>
    enTransaccion(async (bd) => {
      await expect(
        bd.$transaction((t) =>
          t.budgetAlert.create({ data: { mes: '2031-13', pct: 50, gastoUsd: 1, topeUsd: 2 } }),
        ),
      ).rejects.toThrow();
      await expect(
        bd.$transaction((t) =>
          t.budgetAlert.create({ data: { mes: '2031-03', pct: 0, gastoUsd: 1, topeUsd: 2 } }),
        ),
      ).rejects.toThrow();
      await expect(
        bd.$transaction((t) =>
          t.budgetAlert.create({ data: { mes: '2031-03', pct: 150, gastoUsd: 1, topeUsd: 2 } }),
        ),
      ).rejects.toThrow();
      // El techo de DEGRADAR (200 %) sí vale.
      await bd.budgetAlert.create({ data: { mes: '2031-03', pct: 200, gastoUsd: 4, topeUsd: 2 } });
    }));
});
