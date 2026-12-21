import { nombreArchivo } from '@interoffice/cotizacion';
import { crearClientePrisma, type ClientePrisma } from '@interoffice/db';
import { afterAll, describe, expect, it } from 'vitest';
import { conPuntosDeGuardado } from '../pruebas/puntos-de-guardado.prueba.js';
import { enviarCotizacion, type EnviadorCotizacion } from './cotizaciones.js';

/**
 * El envío de la cotización contra PostgreSQL real (PRUEBAS_BD=1). Cada prueba corre en una
 * transacción que se deshace.
 */
const conBd = process.env['PRUEBAS_BD'] === '1' && !!process.env['DATABASE_URL'];

class Deshacer extends Error {}

type Mensaje = Parameters<EnviadorCotizacion['enviar']>[0];

function enviadorDePrueba(caido = false) {
  const enviados: Mensaje[] = [];
  const enviador: EnviadorCotizacion = {
    enviar: (mensaje) => {
      if (caido) return Promise.reject(new Error('SMTP caído'));
      enviados.push(mensaje);
      return Promise.resolve();
    },
  };
  return { enviador, enviados };
}

async function cotizacion(
  bd: ClientePrisma,
  enviadaA = ['cliente@prueba.test'],
  copias: { copiaA?: string; otrosPara?: string[]; cc?: string[]; cco?: string[] } = {},
) {
  return bd.quote.create({
    data: {
      priceListNumero: 1,
      ivaPorcentaje: 19,
      subtotal: 200_000n,
      iva: 38_000n,
      total: 238_000n,
      enviadaA,
      ...copias,
      items: {
        create: [
          {
            codigo: 'P-1',
            referencia: 'REF-1',
            descripcion: 'Rodachina de prueba',
            cantidad: 2,
            precioUnit: 100_000,
            orden: 0,
          },
        ],
      },
    },
    select: { id: true, numero: true },
  });
}

describe.skipIf(!conBd)('envío de la cotización contra la BD', { timeout: 30_000 }, () => {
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

  it('envía el PDF de la BD a los destinatarios guardados y la marca ENVIADA', async () => {
    await enTransaccion(async (bd) => {
      const { id, numero } = await cotizacion(bd);
      const { enviador, enviados } = enviadorDePrueba();
      const ahora = new Date('2026-12-13T15:00:00Z');
      const resultado = await enviarCotizacion(bd, enviador, id, {
        ultimoIntento: false,
        ahora: () => ahora,
      });
      expect(resultado).toBe('ENVIADA');
      expect(enviados).toHaveLength(1);
      const [mensaje] = enviados;
      expect(mensaje?.destinos).toEqual({ para: ['cliente@prueba.test'], cc: [], cco: [] });
      expect(mensaje?.adjunto.nombre).toBe(nombreArchivo(numero));
      expect(mensaje?.adjunto.datos.subarray(0, 5).toString()).toBe('%PDF-');
      const guardada = await bd.quote.findUniqueOrThrow({ where: { id } });
      expect(guardada.envioEstado).toBe('ENVIADA');
      expect(guardada.enviadaAt).toEqual(ahora);

      // Un reintento (o un job repetido) no la vuelve a enviar.
      expect(await enviarCotizacion(bd, enviador, id, { ultimoIntento: false })).toBe('YA_ENVIADA');
      expect(enviados).toHaveLength(1);
    });
  });

  it('sale a los destinatarios guardados, también a la copia de antes de la 0.26', async () => {
    await enTransaccion(async (bd) => {
      const { id } = await cotizacion(bd, ['cliente@prueba.test'], {
        copiaA: 'vieja@prueba.test',
        otrosPara: ['jefe@prueba.test'],
        cc: ['caja@prueba.test'],
        cco: ['ventas@prueba.test'],
      });
      const { enviador, enviados } = enviadorDePrueba();
      await enviarCotizacion(bd, enviador, id, { ultimoIntento: false });
      expect(enviados[0]?.destinos).toEqual({
        para: ['cliente@prueba.test', 'jefe@prueba.test'],
        cc: ['caja@prueba.test'],
        cco: ['ventas@prueba.test', 'vieja@prueba.test'],
      });
    });
  });

  it('si el correo falla, lanza el error para reintentar y en el último intento la deja FALLIDA', async () => {
    await enTransaccion(async (bd) => {
      const { id } = await cotizacion(bd);
      const { enviador } = enviadorDePrueba(true);
      await expect(enviarCotizacion(bd, enviador, id, { ultimoIntento: false })).rejects.toThrow();
      expect((await bd.quote.findUniqueOrThrow({ where: { id } })).envioEstado).toBe('PENDIENTE');
      await expect(enviarCotizacion(bd, enviador, id, { ultimoIntento: true })).rejects.toThrow();
      expect((await bd.quote.findUniqueOrThrow({ where: { id } })).envioEstado).toBe('FALLIDA');
    });
  });

  it('no envía una que no existe o no tiene destinatarios', async () => {
    await enTransaccion(async (bd) => {
      const { enviador, enviados } = enviadorDePrueba();
      expect(
        await enviarCotizacion(bd, enviador, '01900000-0000-7000-8000-000000000000', {
          ultimoIntento: false,
        }),
      ).toBe('NO_EXISTE');
      const { id } = await cotizacion(bd, []);
      expect(await enviarCotizacion(bd, enviador, id, { ultimoIntento: false })).toBe('NO_EXISTE');
      expect(enviados).toHaveLength(0);
    });
  });
});
