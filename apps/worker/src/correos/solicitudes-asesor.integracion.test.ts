import { crearClientePrisma, type ClientePrisma } from '@interoffice/db';
import { CORREO_COMERCIAL } from '@interoffice/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { conPuntosDeGuardado } from '../pruebas/puntos-de-guardado.prueba.js';
import {
  enviarSolicitud,
  type EnviadorSolicitudes,
  type MensajeSolicitud,
} from './solicitudes-asesor.js';

/** «Contactar asesor» contra PostgreSQL real (PRUEBAS_BD=1), en una transacción que se deshace. */
const conBd = process.env['PRUEBAS_BD'] === '1' && !!process.env['DATABASE_URL'];

class Deshacer extends Error {}

describe.skipIf(!conBd)('el correo de «Contactar asesor»', { timeout: 30_000 }, () => {
  const prisma = crearClientePrisma(process.env['DATABASE_URL'] ?? '', { maxConexiones: 2 });
  afterAll(() => prisma.$disconnect());

  async function enTransaccion(prueba: (bd: ClientePrisma) => Promise<void>) {
    await prisma
      .$transaction(async (tx) => {
        const bd = conPuntosDeGuardado(tx as unknown as ClientePrisma);
        await bd.ajuste.deleteMany();
        await prueba(bd);
        throw new Deshacer();
      })
      .catch((error: unknown) => {
        if (!(error instanceof Deshacer)) throw error;
      });
  }

  async function solicitud(bd: ClientePrisma, conCotizacion: boolean) {
    const lista = await bd.priceList.findFirstOrThrow({ select: { id: true } });
    const cliente = await bd.client.create({
      data: {
        tipo: 'EMPRESA',
        tipoDoc: 'NIT',
        documento: '990000099',
        dv: 1,
        nombre: 'Muebles de prueba',
        email: 'compras@prueba.test',
        priceListId: lista.id,
        origen: 'ADMIN',
        esPrueba: true,
      },
      select: { id: true },
    });
    const cotizacion = conCotizacion
      ? await bd.quote.create({
          data: {
            clientId: cliente.id,
            priceListNumero: 1,
            ivaPorcentaje: 19,
            subtotal: 100_000n,
            iva: 19_000n,
            total: 119_000n,
            enviadaA: ['compras@prueba.test'],
            items: {
              create: [
                { referencia: 'REF-1', descripcion: 'Silla', cantidad: 1, precioUnit: 100_000 },
              ],
            },
          },
          select: { id: true },
        })
      : null;
    return bd.solicitudAsesor.create({
      data: {
        clientId: cliente.id,
        quoteId: cotizacion?.id ?? null,
        comentario: 'Por favor llamar.',
        productos: [{ referencia: 'TREK', codigo: null, cantidad: 2 }],
      },
      select: { id: true, clientId: true },
    });
  }

  function enviadorDePrueba(caido = false) {
    const enviados: MensajeSolicitud[] = [];
    const enviador: EnviadorSolicitudes = {
      enviar: (mensaje) => {
        if (caido) return Promise.reject(new Error('SMTP caído'));
        enviados.push(mensaje);
        return Promise.resolve();
      },
    };
    return { enviador, enviados };
  }

  it('sin asesores va a comercial, con la cotización adjunta, y no sale dos veces', async () => {
    await enTransaccion(async (bd) => {
      const { id } = await solicitud(bd, true);
      const { enviador, enviados } = enviadorDePrueba();
      expect(await enviarSolicitud(bd, enviador, id, { ultimoIntento: false })).toBe('ENVIADA');
      const [mensaje] = enviados;
      expect(mensaje?.destinos).toEqual({ para: [CORREO_COMERCIAL], cc: [], cco: [] });
      expect(mensaje?.responderA).toBe('compras@prueba.test');
      expect(mensaje?.asunto).toBe('Muebles de prueba necesita hablar con un asesor');
      expect(mensaje?.texto).toContain('> Por favor llamar.');
      expect(mensaje?.texto).toContain('- 2 × TREK');
      expect(mensaje?.adjunto?.datos.subarray(0, 5).toString()).toBe('%PDF-');
      expect(await enviarSolicitud(bd, enviador, id, { ultimoIntento: false })).toBe('YA_ENVIADA');
      expect(enviados).toHaveLength(1);
    });
  });

  it('con asesores en el panel les llega a ellos y no a comercial', async () => {
    await enTransaccion(async (bd) => {
      await bd.ajuste.create({
        data: {
          clave: 'destinos.solicitud_asesor',
          valor: { para: ['a1@prueba.test', 'a2@prueba.test'], cc: ['jefe@prueba.test'], cco: [] },
        },
      });
      const { id } = await solicitud(bd, false);
      const { enviador, enviados } = enviadorDePrueba();
      await enviarSolicitud(bd, enviador, id, { ultimoIntento: false });
      expect(enviados[0]?.destinos).toEqual({
        para: ['a1@prueba.test', 'a2@prueba.test'],
        cc: ['jefe@prueba.test'],
        cco: [],
      });
      expect(enviados[0]?.adjunto).toBeNull();
    });
  });

  it('un fallo se reintenta, el último la deja FALLIDA y sin cliente no hay nada que enviar', async () => {
    await enTransaccion(async (bd) => {
      const { id, clientId } = await solicitud(bd, false);
      const estado = async () =>
        (await bd.solicitudAsesor.findUniqueOrThrow({ where: { id } })).envioEstado;
      const caido = enviadorDePrueba(true).enviador;
      await expect(enviarSolicitud(bd, caido, id, { ultimoIntento: false })).rejects.toThrow();
      expect(await estado()).toBe('PENDIENTE');
      await expect(enviarSolicitud(bd, caido, id, { ultimoIntento: true })).rejects.toThrow();
      expect(await estado()).toBe('FALLIDA');
      await bd.client.delete({ where: { id: clientId } });
      const { enviador } = enviadorDePrueba();
      expect(await enviarSolicitud(bd, enviador, id, { ultimoIntento: true })).toBe('NO_EXISTE');
    });
  });
});
