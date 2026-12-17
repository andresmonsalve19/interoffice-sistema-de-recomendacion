import { describe, expect, it, vi } from 'vitest';
import type { AvisoAdmin } from './alertas-gasto.js';
import {
  diaDeColombia,
  iniciarCupoBrevo,
  lectorBrevo,
  revisarCupo,
  saldoDeCuenta,
  URL_CUENTA_BREVO,
} from './cupo-brevo.js';

/** Una BD en memoria con lo que usa `revisarCupo`. */
function bdFalsa(admins: string[]) {
  const filas = new Map<string, { restantes: number; avisadoAt: Date | null }>();
  const clave = (d: Date) => d.toISOString();
  return {
    filas,
    bd: {
      emailQuota: {
        upsert: ({
          where,
          create,
          update,
        }: {
          where: { dia: Date };
          create: { restantes: number };
          update: { restantes: number };
        }) => {
          const fila = filas.get(clave(where.dia));
          if (fila) fila.restantes = update.restantes;
          else filas.set(clave(where.dia), { restantes: create.restantes, avisadoAt: null });
          return Promise.resolve({});
        },
        updateMany: ({
          where,
          data,
        }: {
          where: { dia: Date; avisadoAt?: null };
          data: { avisadoAt: Date | null };
        }) => {
          const fila = filas.get(clave(where.dia));
          if (!fila || ('avisadoAt' in where && fila.avisadoAt !== null)) {
            return Promise.resolve({ count: 0 });
          }
          fila.avisadoAt = data.avisadoAt;
          return Promise.resolve({ count: 1 });
        },
      },
      adminUser: { findMany: () => Promise.resolve(admins.map((email) => ({ email }))) },
    } as never,
  };
}

const AHORA = new Date('2026-12-17T20:00:00Z');

describe('el cupo de correos de Brevo (ADR-043)', () => {
  it('toma el saldo del plan de envíos de correo, no el de SMS', () => {
    expect(
      saldoDeCuenta({
        plan: [
          { type: 'sms', credits: 15, creditsType: 'sendLimit' },
          { type: 'free', credits: 262, creditsType: 'sendLimit' },
        ],
        email: 'no-se-usa@ejemplo.co',
      }),
    ).toBe(262);
    expect(() => saldoDeCuenta({ plan: [{ type: 'sms', credits: 1 }] })).toThrow();
    expect(() => saldoDeCuenta({ plan: 'raro' })).toThrow();
  });

  it('lee la cuenta con la clave, sin seguir redirecciones y sin mostrar el cuerpo de un error', async () => {
    const pedir = vi.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ plan: [{ type: 'free', credits: 100, creditsType: 'sendLimit' }] }),
        ),
      ),
    );
    expect(await lectorBrevo('clave-de-prueba', pedir as never)()).toBe(100);
    expect(pedir).toHaveBeenCalledWith(
      URL_CUENTA_BREVO,
      expect.objectContaining({
        method: 'GET',
        redirect: 'error',
        headers: expect.objectContaining({ 'api-key': 'clave-de-prueba' }) as object,
      }),
    );
    const caido = vi.fn(() =>
      Promise.resolve(new Response('{"message":"clave mala xyz"}', { status: 401 })),
    );
    await expect(lectorBrevo('x', caido as never)()).rejects.toThrow('Brevo respondió 401.');
  });

  it('guarda el saldo del día de Colombia y avisa una sola vez al pasar el 80 %', async () => {
    const { bd, filas } = bdFalsa(['a@ejemplo.co', 'b@ejemplo.co']);
    const enviados: AvisoAdmin[] = [];
    const enviador = { enviar: (a: AvisoAdmin) => Promise.resolve(void enviados.push(a)) };

    expect(await revisarCupo(bd, () => Promise.resolve(200), enviador, AHORA)).toEqual({
      estado: 'LEIDO',
      restantes: 200,
      avisado: false,
    });
    expect(await revisarCupo(bd, () => Promise.resolve(60), enviador, AHORA)).toMatchObject({
      avisado: true,
    });
    expect(await revisarCupo(bd, () => Promise.resolve(30), enviador, AHORA)).toMatchObject({
      avisado: false,
    });
    expect(enviados).toHaveLength(1);
    expect(enviados[0]?.para).toEqual(['a@ejemplo.co', 'b@ejemplo.co']);
    expect(enviados[0]?.asunto).toBe('El correo del asesor va en el 80 % del cupo de hoy');
    expect(filas.get(diaDeColombia(AHORA).toISOString())?.restantes).toBe(30);
  });

  it('cuenta los correos que anotó el sistema si Brevo no los descontó', async () => {
    const { bd } = bdFalsa(['a@ejemplo.co']);
    const enviados: AvisoAdmin[] = [];
    const enviador = { enviar: (a: AvisoAdmin) => Promise.resolve(void enviados.push(a)) };
    // Brevo dice que quedan los 300, pero el sistema anotó 250 envíos hoy.
    const r = await revisarCupo(
      bd,
      () => Promise.resolve(300),
      enviador,
      AHORA,
      300,
      () => Promise.resolve(250),
    );
    expect(r).toMatchObject({ avisado: true, restantes: 300 });
    expect(enviados[0]?.asunto).toBe('El correo del asesor va en el 83 % del cupo de hoy');
  });

  it('si el correo del aviso falla, lo vuelve a intentar en la vuelta siguiente', async () => {
    const { bd } = bdFalsa(['a@ejemplo.co']);
    const enviar = vi
      .fn()
      .mockRejectedValueOnce(new Error('SMTP caído'))
      .mockResolvedValue(undefined);
    await expect(revisarCupo(bd, () => Promise.resolve(10), { enviar }, AHORA)).rejects.toThrow(
      'SMTP caído',
    );
    expect(await revisarCupo(bd, () => Promise.resolve(10), { enviar }, AHORA)).toMatchObject({
      avisado: true,
    });
    expect(enviar).toHaveBeenCalledTimes(2);
  });

  it('sin clave (o con la marca «ninguna») no crea la cola y quita el horario viejo', async () => {
    for (const clave of [undefined, 'ninguna']) {
      const boss = {
        unschedule: vi.fn(() => Promise.resolve()),
        work: vi.fn(),
        schedule: vi.fn(),
        getQueue: vi.fn(),
      };
      const log = vi.fn();
      expect(
        await iniciarCupoBrevo(boss as never, {} as never, clave, { enviar: vi.fn() }, log),
      ).toBe(false);
      expect(boss.unschedule).toHaveBeenCalledWith('correo.cupo-brevo');
      expect(boss.work).not.toHaveBeenCalled();
      expect(boss.schedule).not.toHaveBeenCalled();
    }
  });

  it('el día es el de Colombia: a las 11 p. m. del 17 sigue siendo el 17', () => {
    expect(diaDeColombia(new Date('2026-12-18T04:00:00Z')).toISOString()).toBe(
      '2026-12-17T00:00:00.000Z',
    );
  });
});
