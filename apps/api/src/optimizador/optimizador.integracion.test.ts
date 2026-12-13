import {
  crearModeloGuionado,
  type AgenteIA,
  type FabricaDeModelos,
  type Guion,
  type LlamadaVista,
} from '@interoffice/ai';
import { afterAll, describe, expect, it } from 'vitest';
import type { CasoDorado } from '../evaluacion/set-dorado.js';
import {
  clientePruebas,
  conApp,
  conBd,
  TOPE_E2E,
  type ContextoE2e,
} from '../pruebas/app-bd.prueba.js';
import { OptimizadorService } from './optimizador.service.js';

/**
 * El optimizador contra la BD (tarea 7.3, ADR-027), con modelos de guion y sin red: arma la
 * evidencia sin datos personales, aplica el cambio en código, corre el set dorado con la base y
 * con el candidato, y solo deja la propuesta si mejora sin aumentar las fallas críticas.
 */
describe.skipIf(!conBd)('Optimizador', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  const CLAVE = `sk-prueba-${'o'.repeat(30)}OP01`;
  const PROMPT_OPTIMIZADOR = 'Prompt de prueba del OPTIMIZADOR';
  const REGLA = 'Responda siempre con cortesía y de usted.';
  const NUEVA = 'Si le preguntan por la garantía, cite la política con su herramienta.';
  let guion: Guion = () => ({ texto: 'Sin guion.' });
  const fabrica: FabricaDeModelos = (_proveedor, modelo) =>
    crearModeloGuionado((llamada) => guion(llamada), modelo);

  const SET: CasoDorado[] = [
    {
      id: 'P01',
      titulo: 'Garantía citada',
      lista: 1,
      turnos: ['¿Qué garantía tienen?'],
      esperado: { politicas: ['GARANTIA'], contacto: true },
    },
    { id: 'P02', titulo: 'Saludo', lista: 1, turnos: ['Hola'], esperado: {} },
  ];

  /** Los agentes con sus prompts y una BD sin evidencia previa (se deshace al final). */
  async function configurar({ bd, enviar, reautenticar }: ContextoE2e) {
    await bd.improvementProposal.deleteMany();
    await bd.evalRun.deleteMany();
    await bd.feedback.deleteMany();
    await bd.conversationEval.deleteMany();
    await reautenticar();
    const clave = await enviar('POST', '/admin-api/ia/claves', {
      proveedor: 'OPENAI',
      clave: CLAVE,
    });
    expect(clave.statusCode).toBe(201);
    const agentes: AgenteIA[] = ['ASESOR', 'REPUESTOS', 'COTIZADOR', 'OPTIMIZADOR'];
    const ids: Partial<Record<AgenteIA, { id: string; version: number }>> = {};
    for (const agente of agentes) {
      await bd.agentConfig.deleteMany({ where: { agente } });
      await bd.promptVersion.updateMany({
        where: { agente, estado: 'ACTIVA' },
        data: { estado: 'ARCHIVADA' },
      });
      const ultima = await bd.promptVersion.findFirst({
        where: { agente },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const prompt = await bd.promptVersion.create({
        data: {
          agente,
          version: (ultima?.version ?? 0) + 1,
          contenido:
            agente === 'OPTIMIZADOR'
              ? PROMPT_OPTIMIZADOR
              : `Prompt de prueba de ${agente}.\n${REGLA}\nNunca invente datos.`,
          estado: 'ACTIVA',
          autor: 'HUMANO',
        },
        select: { id: true, version: true },
      });
      ids[agente] = prompt;
      await bd.agentConfig.create({
        data: {
          agente,
          proveedor: 'OPENAI',
          modelo: `modelo-${agente.toLowerCase()}`,
          maxTokens: 400,
          promptVersionId: prompt.id,
        },
      });
    }
    return ids;
  }

  /** Un 👎 con comentario en una conversación reciente. */
  async function votoNegativo(bd: ContextoE2e['bd'], comentario: string) {
    const conv = await bd.conversation.create({
      data: { priceListNumero: 1 },
      select: { id: true },
    });
    const mensaje = await bd.message.create({
      data: { conversationId: conv.id, rol: 'ASISTENTE', contenido: 'Con gusto.' },
      select: { id: true },
    });
    await bd.feedback.create({
      data: { conversationId: conv.id, messageId: mensaje.id, valor: 'DOWN', comentario },
    });
  }

  /** El chat: con la regla nueva cita la garantía y da el contacto; sin ella, no. */
  function chat(llamada: LlamadaVista) {
    if (llamada.system.includes(NUEVA) && llamada.ultimoUsuario.includes('garantía')) {
      return llamada.resultados.length === 0
        ? { llamadas: [{ herramienta: 'politicas', entrada: { tema: 'GARANTIA' } }] }
        : { texto: 'La garantía es la de la política. Comercial: 313 529 34 49.' };
    }
    return { texto: 'Con gusto.' };
  }

  const respuesta = (reemplazar: string, diagnostico = 'El asesor no cita la garantía.') =>
    JSON.stringify({
      diagnostico,
      grupos: [
        { patron: 'No cita políticas', agente: 'ASESOR', criterios: ['politicas'], casos: 1 },
      ],
      propuesta: {
        agente: 'ASESOR',
        tipo: 'REGLA',
        justificacion: 'Las preguntas por la garantía quedan sin la política.',
        cambios: [{ buscar: REGLA, reemplazar }],
      },
    });

  it('deja la propuesta PENDIENTE si el candidato mejora, sin tocar el prompt activo', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { bd, app } = contexto;
        const ids = await configurar(contexto);
        await votoNegativo(bd, 'No me dijo la garantía, escríbanme a ana.perez@correo.com');
        const evidencias: string[] = [];
        guion = (llamada) => {
          if (llamada.system.includes(PROMPT_OPTIMIZADOR)) {
            evidencias.push(llamada.ultimoUsuario);
            return { texto: respuesta(`${REGLA}\n${NUEVA}`, 'Ver ana.perez@correo.com') };
          }
          return chat(llamada);
        };

        const corridas: string[] = [];
        const resultado = await app
          .get(OptimizadorService)
          .proponer(
            { concurrencia: 1, alTerminarCaso: (c, r) => corridas.push(`${c}:${r.id}`) },
            SET,
          );

        expect(resultado.estado).toBe('PROPUESTA');
        if (resultado.estado !== 'PROPUESTA') return;
        expect(corridas).toEqual(['base:P01', 'base:P02', 'candidato:P01', 'candidato:P02']);
        // Al proveedor no va el correo del comentario.
        expect(evidencias).toHaveLength(1);
        expect(evidencias[0]).toContain('No me dijo la garantía');
        expect(evidencias[0]).not.toContain('ana.perez');
        expect(evidencias[0]).toContain(`<prompt agente="ASESOR">`);
        expect(resultado.metricas).toMatchObject({
          base: { puntaje: 50, entera: true },
          candidato: { puntaje: 100, entera: true, criticas: 0 },
          deltaPuntaje: 50,
          mejoraron: ['P01'],
          empeoraron: [],
          cumpleRegla: true,
        });
        expect(resultado.metricas.base.criticas).toBeGreaterThan(0);
        expect(resultado.diff).toContain(`+${NUEVA}`);

        const version = await bd.promptVersion.findUniqueOrThrow({
          where: { id: resultado.promptVersionId },
        });
        expect(version).toMatchObject({
          agente: 'ASESOR',
          estado: 'PROPUESTA',
          autor: 'OPTIMIZADOR',
          version: (ids.ASESOR?.version ?? 0) + 1,
          evalRunId: resultado.metricas.candidato.evalRunId,
        });
        expect(version.contenido).toContain(NUEVA);
        const propuesta = await bd.improvementProposal.findUniqueOrThrow({
          where: { id: resultado.propuestaId },
        });
        expect(propuesta).toMatchObject({
          tipo: 'REGLA',
          agente: 'ASESOR',
          estado: 'PENDIENTE',
          promptVersionId: version.id,
        });
        // Lo que escribió el modelo se guarda sin el correo.
        expect(JSON.stringify(propuesta.evidencia)).not.toContain('ana.perez');
        expect(propuesta.evidencia).toMatchObject({
          fuentes: { negativos: 1, calificadas: 0 },
          metricas: { cumpleRegla: true },
        });
        // El prompt activo sigue siendo el mismo: nada se publica sin el admin (7.4).
        const config = await bd.agentConfig.findUniqueOrThrow({ where: { agente: 'ASESOR' } });
        expect(config.promptVersionId).toBe(ids.ASESOR?.id);
        const candidata = await bd.evalRun.findUniqueOrThrow({
          where: { id: resultado.metricas.candidato.evalRunId ?? '' },
        });
        expect(candidata.promptVersionId).toBe(version.id);
        const acciones = await bd.auditLog.findMany({
          where: { accion: { in: ['prompt.propuesto', 'propuesta.creada'] } },
          select: { accion: true, actorId: true },
        });
        expect(acciones.map((a) => a.accion).sort()).toEqual([
          'prompt.propuesto',
          'propuesta.creada',
        ]);
      },
      { ia: { fabrica, esperaBaseMs: 1 } },
    );
  });

  it('descarta el candidato que no mejora y rechaza en código un cambio con precio', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { bd, app } = contexto;
        await configurar(contexto);
        await votoNegativo(bd, 'Muy lento');
        const servicio = app.get(OptimizadorService);
        let propuesta = respuesta(`${REGLA}\nSea breve.`);
        guion = (llamada) =>
          llamada.system.includes(PROMPT_OPTIMIZADOR) ? { texto: propuesta } : chat(llamada);
        const versiones = await bd.promptVersion.count();

        const sinMejora = await servicio.proponer({ concurrencia: 1 }, SET);
        expect(sinMejora).toMatchObject({
          estado: 'NO_MEJORA',
          agente: 'ASESOR',
          metricas: { deltaPuntaje: 0, cumpleRegla: false },
        });
        expect(await bd.promptVersion.count()).toBe(versiones);
        expect(await bd.improvementProposal.count()).toBe(0);
        expect(await bd.auditLog.count({ where: { accion: 'prompt.descartado' } })).toBe(1);

        // Un precio en el cambio: se rechaza sin correr el set dorado.
        propuesta = respuesta(`${REGLA}\nLa silla Atlas vale $ 450.000.`);
        const corridas = await bd.evalRun.count();
        expect(await servicio.proponer({ concurrencia: 1 }, SET)).toMatchObject({
          estado: 'CAMBIOS_RECHAZADOS',
          rechazo: 'PRECIO',
        });
        expect(await bd.evalRun.count()).toBe(corridas);
        expect(await bd.promptVersion.count()).toBe(versiones);

        // Sin propuesta: solo el diagnóstico.
        propuesta = JSON.stringify({ diagnostico: 'Todo bien.', grupos: [], propuesta: null });
        expect(await servicio.proponer({ concurrencia: 1 }, SET)).toEqual({
          estado: 'SIN_PROPUESTA',
          diagnostico: 'Todo bien.',
        });
        propuesta = 'No es JSON';
        expect(await servicio.proponer({ concurrencia: 1 }, SET)).toEqual({
          estado: 'RESPUESTA_INVALIDA',
        });
      },
      { ia: { fabrica, esperaBaseMs: 1 } },
    );
  });

  it('sin evidencia, sin configuración o con propuestas de sobra no llama al modelo', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { bd, app } = contexto;
        await configurar(contexto);
        let llamadas = 0;
        guion = () => {
          llamadas += 1;
          return { texto: 'Con gusto.' };
        };
        const servicio = app.get(OptimizadorService);
        expect(await servicio.proponer({}, SET)).toEqual({ estado: 'SIN_EVIDENCIA' });
        // Un voto fuera de la ventana no cuenta.
        await votoNegativo(bd, 'Viejo');
        await bd.feedback.updateMany({ data: { createdAt: new Date('2020-01-01T00:00:00Z') } });
        expect(await servicio.proponer({ ventanaDias: 7 }, SET)).toEqual({
          estado: 'SIN_EVIDENCIA',
        });
        expect(await servicio.proponer({ sinBase: true }, SET)).toEqual({ estado: 'SIN_BASE' });

        await bd.improvementProposal.createMany({
          data: Array.from({ length: 10 }, () => ({
            tipo: 'PROMPT' as const,
            diff: '-a\n+b',
            justificacion: 'Prueba',
            evidencia: {},
          })),
        });
        expect(await servicio.proponer({}, SET)).toEqual({ estado: 'MUCHAS_PENDIENTES' });

        await bd.agentConfig.deleteMany({ where: { agente: 'OPTIMIZADOR' } });
        expect(await servicio.proponer({}, SET)).toEqual({ estado: 'SIN_CONFIGURACION' });
        expect(llamadas).toBe(0);
      },
      { ia: { fabrica, esperaBaseMs: 1 } },
    );
  });
});
