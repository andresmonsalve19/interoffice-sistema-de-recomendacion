import { COLA_AVISO_COPIA_COMERCIAL } from '@interoffice/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { clientePruebas, conApp, conBd, cuerpo, TOPE_E2E } from '../pruebas/app-bd.prueba.js';

const RUTA = '/admin-api/configuracion/comercial';

interface Ajustes {
  correoCopiaCotizaciones: string | null;
  updatedAt: string | null;
}

/** El correo de comercial que recibe copia de las cotizaciones (context/12 B4, ADR-023). */
describe.skipIf(!conBd)('Ajustes de comercial contra la BD', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  it('cambia la copia con reautenticación, la audita enmascarada y avisa a los admins', () =>
    conApp(prisma, async ({ enviar, reautenticar, bd, encolados }) => {
      // Desde cero: la BD de desarrollo pudo traer la fila (la prueba se deshace al final).
      await bd.salesConfig.deleteMany();
      const previas = (
        await bd.auditLog.findMany({ where: { entidad: 'SalesConfig' }, select: { id: true } })
      ).map((f) => f.id);
      const avisos = () => encolados.filter((e) => e.cola === COLA_AVISO_COPIA_COMERCIAL);

      const vacio = await enviar('GET', RUTA);
      expect(vacio.statusCode).toBe(200);
      expect(cuerpo<Ajustes>(vacio)).toEqual({ correoCopiaCotizaciones: null, updatedAt: null });

      const sinReauth = await enviar('PUT', RUTA, {
        correoCopiaCotizaciones: 'comercial@ejemplo.co',
      });
      expect(sinReauth.statusCode).toBe(403);
      expect(cuerpo(sinReauth)).toMatchObject({ error: 'reautenticacion_requerida' });
      await reautenticar();

      for (const invalido of [
        { correoCopiaCotizaciones: 'no-es-un-correo' },
        { correoCopiaCotizaciones: 'comercial@ejemplo.co', extra: 1 },
        {},
      ]) {
        const r = await enviar('PUT', RUTA, invalido);
        expect(r.statusCode, JSON.stringify(invalido)).toBe(400);
      }

      const creado = await enviar('PUT', RUTA, { correoCopiaCotizaciones: 'comercial@ejemplo.co' });
      expect(creado.statusCode).toBe(200);
      expect(cuerpo<Ajustes>(await enviar('GET', RUTA)).correoCopiaCotizaciones).toBe(
        'comercial@ejemplo.co',
      );
      // Guardar lo mismo no escribe, no audita ni avisa.
      expect(
        (await enviar('PUT', RUTA, { correoCopiaCotizaciones: 'comercial@ejemplo.co' })).statusCode,
      ).toBe(200);
      const quitado = await enviar('PUT', RUTA, { correoCopiaCotizaciones: null });
      expect(quitado.statusCode).toBe(200);
      expect(cuerpo<Ajustes>(quitado).correoCopiaCotizaciones).toBeNull();
      expect(cuerpo<Ajustes>(await enviar('GET', RUTA)).correoCopiaCotizaciones).toBeNull();

      const auditoria = await bd.auditLog.findMany({
        where: { entidad: 'SalesConfig', id: { notIn: previas } },
        orderBy: { id: 'asc' },
      });
      expect(auditoria.map((f) => f.accion)).toEqual([
        'ajustes_comercial.creados',
        'ajustes_comercial.cambiados',
      ]);
      // Nunca el correo completo: solo la máscara que deja ver el dominio.
      expect(auditoria[0]?.antes).toBeNull();
      expect(auditoria[0]?.despues).toEqual({ copia: 'c***@ejemplo.co' });
      expect(auditoria[1]?.antes).toEqual({ copia: 'c***@ejemplo.co' });
      expect(JSON.stringify(auditoria)).not.toContain('comercial@');

      expect(avisos().map((a) => a.datos)).toEqual([
        { antes: null, despues: 'c***@ejemplo.co' },
        { antes: 'c***@ejemplo.co', despues: null },
      ]);
      expect(JSON.stringify(avisos())).not.toContain('comercial@');
    }));
});
