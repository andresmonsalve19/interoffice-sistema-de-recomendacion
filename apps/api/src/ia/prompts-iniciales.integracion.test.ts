import { PROMPT_EVALUADOR, PROMPT_OPTIMIZADOR, PROMPTS_INICIALES } from '@interoffice/ai';
import { afterAll, describe, expect, it } from 'vitest';
import { clientePruebas, conApp, conBd, TOPE_E2E } from '../pruebas/app-bd.prueba.js';
import { cargarPromptsIniciales } from './prompts-iniciales.js';
import { huellaPrompt } from './prompts.service.js';

/** Los prompts iniciales desde la consola (tarea 5.3): solo a los agentes sin versiones. */
describe.skipIf(!conBd)('IA: prompts iniciales', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  it('crea la versión 1 activa, la ata a la configuración y no toca lo que ya existe', async () => {
    await conApp(prisma, async ({ bd }) => {
      // Una BD sin prompts (se deshace al final), con el asesor ya configurado.
      await bd.agentConfig.deleteMany();
      await bd.promptVersion.deleteMany();
      const config = await bd.agentConfig.create({
        data: { agente: 'ASESOR', proveedor: 'OPENAI', modelo: 'gpt-prueba', maxTokens: 400 },
      });
      const repuestos = await bd.promptVersion.create({
        data: { agente: 'REPUESTOS', version: 1, contenido: 'texto propio', autor: 'HUMANO' },
      });

      const resultados = await cargarPromptsIniciales(bd, { activar: true });
      expect(resultados).toEqual([
        { agente: 'ASESOR', accion: 'activado', version: 1 },
        { agente: 'REPUESTOS', accion: 'omitido', motivo: 'ya_tiene_versiones' },
        { agente: 'COTIZADOR', accion: 'activado', version: 1 },
        { agente: 'GUARDIAN', accion: 'activado', version: 1 },
        { agente: 'EVALUADOR', accion: 'activado', version: 1 },
        { agente: 'OPTIMIZADOR', accion: 'activado', version: 1 },
      ]);
      // El del evaluador asíncrono (7.1) también.
      const evaluador = await bd.promptVersion.findFirstOrThrow({ where: { agente: 'EVALUADOR' } });
      expect(evaluador.contenido).toBe(PROMPT_EVALUADOR);
      // Y el del optimizador (7.3).
      const optimizador = await bd.promptVersion.findFirstOrThrow({
        where: { agente: 'OPTIMIZADOR' },
      });
      expect(optimizador.contenido).toBe(PROMPT_OPTIMIZADOR);

      const asesor = await bd.promptVersion.findFirstOrThrow({ where: { agente: 'ASESOR' } });
      expect(asesor).toMatchObject({ estado: 'ACTIVA', autor: 'HUMANO' });
      expect(asesor.contenido).toBe(PROMPTS_INICIALES.ASESOR);
      const atada = await bd.agentConfig.findUniqueOrThrow({ where: { id: config.id } });
      expect(atada.promptVersionId).toBe(asesor.id);
      // El de repuestos sigue como estaba.
      const intacto = await bd.promptVersion.findUniqueOrThrow({ where: { id: repuestos.id } });
      expect(intacto).toMatchObject({ estado: 'BORRADOR', contenido: 'texto propio' });

      // La auditoría: acción del sistema, con la huella y nunca el texto.
      const filas = await bd.auditLog.findMany({
        where: { entidadId: { in: [asesor.id, config.id] } },
        orderBy: { createdAt: 'asc' },
      });
      expect(filas.map((f) => [f.accion, f.actorId])).toEqual([
        ['prompt.activado', null],
        ['agente_ia.prompt_cambiado', null],
      ]);
      expect(filas[0]?.despues).toMatchObject({ huella: huellaPrompt(PROMPTS_INICIALES.ASESOR) });
      expect(JSON.stringify(filas)).not.toContain(PROMPTS_INICIALES.ASESOR.slice(0, 60));

      // Repetirlo no cambia nada.
      const otraVez = await cargarPromptsIniciales(bd, { activar: true });
      expect(otraVez.every((r) => r.accion === 'omitido')).toBe(true);
    });
  });

  it('sin --activar deja borradores y no toca la configuración', async () => {
    await conApp(prisma, async ({ bd }) => {
      await bd.agentConfig.deleteMany();
      await bd.promptVersion.deleteMany();
      const resultados = await cargarPromptsIniciales(bd, { activar: false });
      expect(resultados.map((r) => r.accion)).toEqual([
        'creado',
        'creado',
        'creado',
        'creado',
        'creado',
        'creado',
      ]);
      expect(await bd.promptVersion.count({ where: { estado: 'BORRADOR' } })).toBe(6);
      expect(await bd.promptVersion.count({ where: { estado: 'ACTIVA' } })).toBe(0);
    });
  });
});
