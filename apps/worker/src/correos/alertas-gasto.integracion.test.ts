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
  { tope = 50, alertasPct = [50, 80], accion = 'BLOQUEAR' as const } = {},
) {
  await bd.budgetAlert.deleteMany({});
  await bd.adminUser.updateMany({ data: { activo: false } });
  for (const email of ['b@prueba.test', 'a@prueba.test']) {
    await bd.adminUser.create({ data: { email, nombre: 'Prueba', passwordHash: 'x' } });
  }
  await bd.adminUser.create({
    data: { email: 'inactivo@prueba.test', nombre: 'Prueba', passwordHash: 'x', activo: false },
  });
  await bd.budgetConfig.upsert({
    where: { id: 1 },
    create: { id: 1, topeMensualUsd: tope, alertasPct, accionAlTope: accion },
    update: { topeMensualUsd: tope, alertasPct, accionAlTope: accion },
  });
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
    }));
});
