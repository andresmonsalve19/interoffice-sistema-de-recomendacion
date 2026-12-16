import { afterAll, describe, expect, it } from 'vitest';
import { clientePruebas, conApp, conBd, cuerpo, TOPE_E2E } from '../pruebas/app-bd.prueba.js';
import type { ConteosMenu } from './panel.service.js';

const RUTA = '/admin-api/panel/conteos';

/** Los totales del menú lateral del panel (docs/11, etapa 1). */
describe.skipIf(!conBd)('Conteos del menú contra la BD', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  it('cuenta cada sección como sus listados y solo las propuestas pendientes', () =>
    conApp(prisma, async ({ enviar, bd }) => {
      const respuesta = await enviar('GET', RUTA);
      expect(respuesta.statusCode).toBe(200);
      const conteos = cuerpo<ConteosMenu>(respuesta);
      expect(conteos).toEqual({
        productos: await bd.product.count(),
        listas: await bd.priceList.count(),
        clientes: await bd.client.count(),
        importaciones: await bd.importJob.count(),
        propuestasPendientes: await bd.improvementProposal.count({
          where: { estado: 'PENDIENTE' },
        }),
        conversaciones: await bd.conversation.count(),
        cotizaciones: await bd.quote.count(),
        retroalimentacion: await bd.feedback.count(),
      });
      expect(conteos.listas).toBeGreaterThanOrEqual(2);
    }));

  it('sin sesión del admin no responde', () =>
    conApp(prisma, async ({ web }) => {
      const respuesta = await web('GET', RUTA);
      expect(respuesta.statusCode).toBe(401);
    }));
});
