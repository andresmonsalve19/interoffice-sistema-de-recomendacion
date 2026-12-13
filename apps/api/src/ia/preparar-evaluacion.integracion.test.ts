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
  // conApp corre en una BD con admins: aquí se prueba lo que escribe, no la guarda.
  const sinGuarda = { comprobarBd: () => Promise.resolve() };

  it('se niega en una BD con cuentas de admin', async () => {
    // conApp crea un admin con sesión: es lo que tiene una BD de desarrollo o producción.
    await conApp(prisma, async ({ bd }) => {
      await expect(exigirBdDesechable(bd)).rejects.toBeInstanceOf(PreparacionRechazada);
      // Y la guarda va dentro de prepararEvaluacion: no hace falta acordarse de llamarla.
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
      ).rejects.toBeInstanceOf(PreparacionRechazada);
    });
  });

  it('guarda la clave cifrada y ata el modelo al prompt activo de cada agente del chat', async () => {
    await conApp(prisma, async ({ bd }) => {
      await bd.agentConfig.deleteMany();
      await bd.promptVersion.deleteMany();
      await expect(
        prepararEvaluacion(
          bd,
          {
            proveedor: 'OPENAI',
            modelo: 'modelo-prueba',
            temperatura: 0.3,
            maxTokens: 400,
            clave,
            claveMaestra,
            versionClaveMaestra: 1,
          },
          sinGuarda,
        ),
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
      // Con OpenAI la clave de embeddings sobra: es la misma del proveedor.
      const { agentes, embeddings } = await prepararEvaluacion(
        bd,
        {
          ...datos,
          claveEmbeddings: `sk-otra-${'y'.repeat(30)}wxyz`,
        },
        sinGuarda,
      );
      expect([...agentes].sort()).toEqual([...AGENTES_CONVERSACIONALES].sort());
      expect(embeddings).toBe(true);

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
      await prepararEvaluacion(bd, { ...datos, modelo: 'otro-modelo' }, sinGuarda);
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

  it('con otro proveedor guarda también la clave de OpenAI para los embeddings', async () => {
    await conApp(prisma, async ({ bd }) => {
      await bd.agentConfig.deleteMany();
      await bd.promptVersion.deleteMany();
      await cargarPromptsIniciales(bd, { activar: true });
      const datos = {
        proveedor: 'ANTHROPIC' as const,
        modelo: 'modelo-prueba',
        temperatura: 0.3,
        maxTokens: 400,
        clave,
        claveMaestra,
        versionClaveMaestra: 1,
      };
      await bd.aIProviderConfig.updateMany({ data: { activo: false } });
      expect((await prepararEvaluacion(bd, datos, sinGuarda)).embeddings).toBe(false);
      expect(
        await bd.aIProviderConfig.count({ where: { proveedor: 'OPENAI', activo: true } }),
      ).toBe(0);

      const claveEmbeddings = `sk-otra-${'y'.repeat(30)}wxyz`;
      expect(
        (await prepararEvaluacion(bd, { ...datos, claveEmbeddings }, sinGuarda)).embeddings,
      ).toBe(true);
      const activas = await bd.aIProviderConfig.findMany({
        where: { activo: true },
        select: { id: true, proveedor: true, apiKeyEnc: true, last4: true },
      });
      expect(activas.map((a) => `${a.proveedor}:${a.last4}`).sort()).toEqual([
        'ANTHROPIC:abcd',
        'OPENAI:wxyz',
      ]);
      const openai = activas.find((a) => a.proveedor === 'OPENAI');
      if (!openai) throw new Error('falta la clave de OpenAI');
      const enClaro = descifrar(claveMaestra, openai.apiKeyEnc, contextoClave(openai.id));
      expect(enClaro.toString('utf8')).toBe(claveEmbeddings);
      const configs = await bd.agentConfig.findMany({ select: { proveedor: true } });
      expect(new Set(configs.map((c) => c.proveedor))).toEqual(new Set(['ANTHROPIC']));
    });
  });
});
