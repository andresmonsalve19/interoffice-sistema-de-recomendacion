import { randomBytes } from 'node:crypto';
import { AGENTES_CONVERSACIONALES } from '@interoffice/ai';
import { afterAll, describe, expect, it } from 'vitest';
import { descifrar } from '../comun/cifrado.js';
import { clientePruebas, conApp, conBd, TOPE_E2E } from '../pruebas/app-bd.prueba.js';
import { contextoClave } from './claves.service.js';
import {
  CORREO_ADMIN_EVALUACION,
  exigirBdDesechable,
  PreparacionRechazada,
  prepararEvaluacion,
} from './preparar-evaluacion.js';
import { cargarPromptsIniciales } from './prompts-iniciales.js';

/** La BD desechable del flujo de evaluaciones (tarea 7.2, ADR-026). */
describe.skipIf(!conBd)('IA: preparar la evaluación', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());
  const claveMaestra = randomBytes(32);
  const clave = `sk-prueba-${'x'.repeat(30)}abcd`;

  it('se niega en una BD con cuentas de admin', async () => {
    // conApp crea un admin con sesión: es lo que tiene una BD de desarrollo o producción.
    await conApp(prisma, async ({ bd }) => {
      await expect(exigirBdDesechable(bd)).rejects.toBeInstanceOf(PreparacionRechazada);
    });
  });

  it('guarda la clave cifrada y ata el modelo al prompt activo de cada agente del chat', async () => {
    await conApp(prisma, async ({ bd }) => {
      await bd.agentConfig.deleteMany();
      await bd.promptVersion.deleteMany();
      await expect(
        prepararEvaluacion(bd, {
          proveedor: 'OPENAI',
          modelo: 'modelo-prueba',
          temperatura: 0.3,
          maxTokens: 400,
          clave,
          claveMaestra,
          versionClaveMaestra: 1,
        }),
      ).rejects.toThrow(/Sin prompt activo/);

      await cargarPromptsIniciales(bd, { activar: true });
      const datos = {
        proveedor: 'OPENAI' as const,
        modelo: 'modelo-prueba',
        temperatura: 0.3,
        maxTokens: 400,
        clave,
        claveMaestra,
        versionClaveMaestra: 1,
      };
      const { agentes } = await prepararEvaluacion(bd, datos);
      expect([...agentes].sort()).toEqual([...AGENTES_CONVERSACIONALES].sort());

      const configs = await bd.agentConfig.findMany({ include: { promptVersion: true } });
      expect(configs).toHaveLength(AGENTES_CONVERSACIONALES.length);
      for (const c of configs) {
        expect(c).toMatchObject({ proveedor: 'OPENAI', modelo: 'modelo-prueba', maxTokens: 400 });
        expect(c.promptVersion?.estado).toBe('ACTIVA');
      }
      const fila = await bd.aIProviderConfig.findFirstOrThrow({
        where: { proveedor: 'OPENAI', activo: true },
        select: {
          id: true,
          apiKeyEnc: true,
          last4: true,
          creadaPor: { select: { email: true, activo: true } },
        },
      });
      const enClaro = descifrar(claveMaestra, fila.apiKeyEnc, contextoClave(fila.id));
      expect(enClaro.toString('utf8')).toBe(clave);
      expect(fila.last4).toBe('abcd');
      // La cuenta que firma no puede entrar al panel.
      expect(fila.creadaPor).toMatchObject({ email: CORREO_ADMIN_EVALUACION, activo: false });

      // Repetirla reemplaza la clave (la vieja queda vacía) y no duplica la cuenta.
      await prepararEvaluacion(bd, { ...datos, modelo: 'otro-modelo' });
      const vieja = await bd.aIProviderConfig.findUniqueOrThrow({
        where: { id: fila.id },
        select: { activo: true, apiKeyEnc: true },
      });
      expect(vieja.activo).toBe(false);
      expect(vieja.apiKeyEnc.length).toBe(0);
      expect(await bd.adminUser.count({ where: { email: CORREO_ADMIN_EVALUACION } })).toBe(1);
      const auditoria = await bd.auditLog.findMany({ where: { accion: 'evaluacion.preparada' } });
      expect(auditoria).toHaveLength(2);
      expect(JSON.stringify(auditoria)).not.toContain('abcd');
    });
  });
});
