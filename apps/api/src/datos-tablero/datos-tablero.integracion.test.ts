import { randomInt } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import {
  clientePruebas,
  conApp,
  conBd,
  type ContextoE2e,
  productoEnBd,
  TOPE_E2E,
} from '../pruebas/app-bd.prueba.js';

type Bd = ContextoE2e['bd'];

/**
 * Lo que la web manda para el tablero (docs/11 etapa 8, ADR-043): las visitas a la entrada y el
 * clic en «Hablar con un asesor». Sin datos de quien visita; el valor del carrito sale de la
 * lista de la sesión.
 */
describe.skipIf(!conBd)('Datos para el tablero', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  async function lista1(bd: Bd) {
    return (
      await bd.priceList.findFirstOrThrow({ where: { esDefault: true }, select: { id: true } })
    ).id;
  }

  it('cuenta las visitas del día sin guardar nada de quien entra, solo desde la web', () =>
    conApp(prisma, async ({ web, bd }) => {
      await bd.dailyVisit.deleteMany();
      expect((await web('POST', '/api/cliente/visita')).statusCode).toBe(204);
      expect((await web('POST', '/api/cliente/visita')).statusCode).toBe(204);
      const ajena = await web('POST', '/api/cliente/visita', undefined, {
        cabeceras: { origin: 'https://otro.sitio' },
      });
      expect(ajena.statusCode).toBe(403);
      const filas = await bd.dailyVisit.findMany();
      expect(filas).toHaveLength(1);
      expect(filas[0]?.visitas).toBe(2);
      // Solo el día y el número.
      expect(Object.keys(filas[0] ?? {}).sort()).toEqual(['dia', 'visitas']);
    }));

  it('el clic en «Hablar con un asesor» guarda el valor del carrito de la lista de la sesión', () =>
    conApp(prisma, async (contexto) => {
      const { web, bd } = contexto;
      expect((await web('POST', '/api/cliente/contacto')).statusCode).toBe(401);
      const l1 = await lista1(bd);
      const cliente = await bd.client.create({
        data: {
          tipo: 'PERSONA_NATURAL',
          tipoDoc: 'CC',
          documento: `7${String(randomInt(0, 1e9)).padStart(9, '0')}`,
          nombre: 'Cliente del tablero',
          email: 'tablero@ejemplo.co',
          priceListId: l1,
          origen: 'ADMIN',
          esPrueba: true,
        },
        select: { id: true, documento: true },
      });
      const galleta = await contexto.entrarCliente(cliente.documento);
      const { id } = await productoEnBd(bd, {
        codigo: `${randomInt(1000, 9999)}`,
        referencia: `T8-${randomInt(0, 1e9)}`,
      });
      await bd.priceListItem.create({ data: { priceListId: l1, productId: id, precio: 150_000 } });
      expect(
        (await web('PUT', '/api/cliente/carrito', { productoId: id, cantidad: 3 }, { galleta }))
          .statusCode,
      ).toBe(200);
      // Un valor que mande la web no se usa: el cuerpo se ignora.
      const clic = await web('POST', '/api/cliente/contacto', { valorCarrito: 1 }, { galleta });
      expect(clic.statusCode).toBe(204);
      const guardado = await bd.contactClick.findFirstOrThrow({
        where: { clientId: cliente.id },
        select: { valorCarrito: true, lineasCarrito: true },
      });
      expect(Number(guardado.valorCarrito)).toBe(450_000);
      expect(guardado.lineasCarrito).toBe(1);
      // El cambio del carrito quedó en su historial, como del cliente.
      expect(
        await bd.cartEvent.findMany({
          where: { clientId: cliente.id },
          select: { tipo: true, origen: true, cantidadDespues: true },
        }),
      ).toEqual([{ tipo: 'AGREGAR', origen: 'CLIENTE', cantidadDespues: 3 }]);
    }));
});
