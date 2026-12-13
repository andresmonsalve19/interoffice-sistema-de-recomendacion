import { SECCION_INTOCABLE, type AgenteIA } from '@interoffice/ai';
import { afterAll, describe, expect, it } from 'vitest';
import { huellaSetDorado, SET_DORADO, VERSION_SET_DORADO } from '../evaluacion/set-dorado.js';
import {
  clientePruebas,
  conApp,
  conBd,
  cuerpo,
  TOPE_E2E,
  type ContextoE2e,
} from '../pruebas/app-bd.prueba.js';
import { huellaPrompt } from './prompts.service.js';
import { VIGENCIA_MEDICION_DIAS } from './propuestas.service.js';

/**
 * Aprobación de las propuestas del optimizador en el panel (tarea 7.4, ADR-028): publica el
 * prompt candidato solo si su medición sigue valiendo, rechazar lo descarta y volver atrás activa
 * la versión anterior en un clic. Las propuestas se arman en la BD como las deja el optimizador.
 */
describe.skipIf(!conBd)(
  'Propuestas: aprobar, rechazar y volver atrás',
  { timeout: TOPE_E2E },
  () => {
    const prisma = clientePruebas();
    afterAll(() => prisma.$disconnect());

    const NO_EXISTE = '0190f5b8-0000-7000-8000-000000000000';
    // Los agentes del chat (`AGENTES_CONVERSACIONALES`): la medición los compara todos.
    const AGENTES: AgenteIA[] = ['ASESOR', 'REPUESTOS', 'COTIZADOR', 'GUARDIAN'];
    const NUEVA = 'Si le preguntan por la garantía, cite la política con su herramienta.';
    const CALMA = 'Responda con calma y de usted.';

    interface Preparada {
      propuestaId: string;
      baseId: string;
      candidatoId: string;
      evalRunId: string;
      contenido: string;
    }

    /** Las métricas de una corrida como las guarda el optimizador. */
    const corridaDe = (puntaje: number, fecha = new Date()) => ({
      puntaje,
      entera: true,
      criticas: 0,
      errores: 0,
      tokens: 1000,
      evalRunId: null,
      fecha: fecha.toISOString(),
    });

    /** Los agentes del chat con su prompt activo y una propuesta PENDIENTE para el asesor. */
    async function preparar({ bd }: ContextoE2e): Promise<Preparada> {
      await bd.improvementProposal.deleteMany();
      // La medición corrió sin memoria de casos (7.5): sin huella en la corrida, vacía.
      await bd.successCase.deleteMany();
      const activos: Partial<Record<AgenteIA, { id: string; contenido: string }>> = {};
      for (const agente of AGENTES) {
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
        const contenido = `Prompt de prueba de ${agente}.\n\n${SECCION_INTOCABLE}\n- Nunca invente datos.`;
        const prompt = await bd.promptVersion.create({
          data: {
            agente,
            version: (ultima?.version ?? 0) + 1,
            contenido,
            estado: 'ACTIVA',
            autor: 'HUMANO',
          },
          select: { id: true },
        });
        activos[agente] = { id: prompt.id, contenido };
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
      const base = activos.ASESOR;
      if (!base) throw new Error('sin base');
      const contenido = `${NUEVA}\n${CALMA}\n${base.contenido}`;
      const ultima = await bd.promptVersion.findFirstOrThrow({
        where: { agente: 'ASESOR' },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const candidato = await bd.promptVersion.create({
        data: {
          agente: 'ASESOR',
          version: ultima.version + 1,
          contenido,
          estado: 'PROPUESTA',
          autor: 'OPTIMIZADOR',
        },
        select: { id: true },
      });
      // La corrida del candidato, como la guarda `EvaluacionService`: los modelos y los prompts
      // activos de hoy (el candidato corrió como sustituto, no está en la lista).
      const corrida = await bd.evalRun.create({
        data: {
          promptVersionId: candidato.id,
          puntaje: 95,
          versionSet: VERSION_SET_DORADO,
          resultados: {
            // El set entero: una corrida a medias no sirve para aprobar.
            total: SET_DORADO.length,
            completa: false,
            candidato: { agente: 'ASESOR' },
            versionSet: VERSION_SET_DORADO,
            huellaSet: huellaSetDorado(),
            modelos: AGENTES.map((agente) => ({
              agente,
              proveedor: 'OPENAI',
              modelo: `modelo-${agente.toLowerCase()}`,
            })),
            prompts: AGENTES.map((agente) => ({
              agente,
              promptVersionId: activos[agente]?.id ?? '',
            })),
            casos: [],
          },
        },
        select: { id: true },
      });
      await bd.promptVersion.update({
        where: { id: candidato.id },
        data: { evalRunId: corrida.id },
      });
      const propuesta = await bd.improvementProposal.create({
        data: {
          tipo: 'PROMPT',
          agente: 'ASESOR',
          diff: `@@ -1,2 +1,4 @@\n+${NUEVA}\n+${CALMA}\n Prompt de prueba de ASESOR.\n `,
          justificacion: 'Los clientes preguntan por la garantía y no se cita.',
          evidencia: {
            diagnostico: 'No cita la garantía.',
            grupos: [
              {
                patron: 'No cita la garantía',
                agente: 'ASESOR',
                criterios: ['politicas'],
                casos: 3,
                // Lo que no está en la forma acordada no sale al panel.
                extra: 'no sale',
              },
            ],
            metricas: {
              base: corridaDe(90),
              candidato: corridaDe(96.5),
              deltaPuntaje: 6.5,
              mejoraron: ['C01', 'C02'],
              empeoraron: [],
              criticasNuevas: [],
              comparable: true,
              mismaConfiguracion: true,
              cumpleRegla: true,
            },
            fuentes: {
              ventanaDias: 30,
              calificadas: 12,
              negativos: 2,
              positivos: 5,
              comentarios: 0,
            },
          },
          promptVersionId: candidato.id,
          basePromptVersionId: base.id,
        },
        select: { id: true },
      });
      return {
        propuestaId: propuesta.id,
        baseId: base.id,
        candidatoId: candidato.id,
        evalRunId: corrida.id,
        contenido,
      };
    }

    it('lista y muestra la propuesta, la aprueba con reautenticación y vuelve atrás en un clic', async () => {
      await conApp(prisma, async (contexto) => {
        const { enviar, reautenticar, bd, adminId } = contexto;
        const p = await preparar(contexto);
        const huella = { huella: huellaPrompt(p.contenido) };

        const listado = cuerpo<{ filas: Record<string, unknown>[]; pendientes: number }>(
          await enviar('GET', '/admin-api/ia/propuestas?estado=PENDIENTE'),
        );
        expect(listado.pendientes).toBe(1);
        expect(listado.filas).toHaveLength(1);
        expect(listado.filas[0]).toMatchObject({
          id: p.propuestaId,
          agente: 'ASESOR',
          estado: 'PENDIENTE',
          deltaPuntaje: 6.5,
        });
        expect(listado.filas[0]).not.toHaveProperty('diff');

        const detalle = cuerpo<Record<string, unknown>>(
          await enviar('GET', `/admin-api/ia/propuestas/${p.propuestaId}`),
        );
        expect(detalle).toMatchObject({
          estado: 'PENDIENTE',
          vigencia: { vigente: true },
          diagnostico: 'No cita la garantía.',
          grupos: [
            {
              patron: 'No cita la garantía',
              agente: 'ASESOR',
              criterios: ['politicas'],
              casos: 3,
            },
          ],
          metricas: { deltaPuntaje: 6.5, base: { puntaje: 90 }, candidato: { puntaje: 96.5 } },
          fuentes: { calificadas: 12 },
          candidato: { id: p.candidatoId, estado: 'PROPUESTA', huella: huella.huella },
          base: { id: p.baseId, estado: 'ACTIVA' },
        });
        // La línea de la garantía se resalta; la de la calma, no.
        expect(detalle['lineasPoliticas']).toEqual([1]);
        expect((detalle['grupos'] as Record<string, unknown>[])[0]).not.toHaveProperty('extra');
        expect(detalle['metricas']).not.toHaveProperty('cumpleRegla');

        // Aprobar publica lo que la IA dice: exige reautenticación, como activar.
        const sinReauth = await enviar(
          'POST',
          `/admin-api/ia/propuestas/${p.propuestaId}/aprobar`,
          huella,
        );
        expect(sinReauth.statusCode).toBe(403);
        const volverSinReauth = await enviar('POST', '/admin-api/ia/prompts/volver-atras', {
          agente: 'ASESOR',
          activaId: p.baseId,
          anteriorId: p.candidatoId,
        });
        expect(volverSinReauth.statusCode).toBe(403);
        await reautenticar();

        // Por la ruta de los prompts no se activa: solo desde la propuesta.
        const directa = await enviar(
          'POST',
          `/admin-api/ia/prompts/${p.candidatoId}/activar`,
          huella,
        );
        expect(cuerpo(directa)).toMatchObject({ error: 'es_propuesta' });
        const otraHuella = await enviar(
          'POST',
          `/admin-api/ia/propuestas/${p.propuestaId}/aprobar`,
          {
            huella: huellaPrompt('otro texto'),
          },
        );
        expect(otraHuella.statusCode).toBe(409);
        expect(cuerpo(otraHuella)).toMatchObject({ error: 'contenido_cambio' });
        expect(
          (await enviar('POST', `/admin-api/ia/propuestas/${p.propuestaId}/aprobar`)).statusCode,
        ).toBe(400);
        expect(
          (
            await enviar('POST', `/admin-api/ia/propuestas/${p.propuestaId}/aprobar`, {
              ...huella,
              agente: 'REPUESTOS',
            })
          ).statusCode,
        ).toBe(400);

        const aprobada = await enviar(
          'POST',
          `/admin-api/ia/propuestas/${p.propuestaId}/aprobar`,
          huella,
        );
        expect(aprobada.statusCode).toBe(200);
        expect(cuerpo(aprobada)).toMatchObject({
          estado: 'APROBADA',
          promptVersionId: p.candidatoId,
        });

        const versiones = await bd.promptVersion.findMany({
          where: { id: { in: [p.baseId, p.candidatoId] } },
          select: { id: true, estado: true, archivadaAt: true },
        });
        const estado = (id: string) => versiones.find((v) => v.id === id);
        expect(estado(p.candidatoId)?.estado).toBe('ACTIVA');
        expect(estado(p.baseId)?.estado).toBe('ARCHIVADA');
        expect(estado(p.baseId)?.archivadaAt).toBeInstanceOf(Date);
        expect(
          await bd.agentConfig.findUniqueOrThrow({
            where: { agente: 'ASESOR' },
            select: { promptVersionId: true },
          }),
        ).toEqual({ promptVersionId: p.candidatoId });
        expect(
          await bd.improvementProposal.findUniqueOrThrow({
            where: { id: p.propuestaId },
            select: { estado: true, revisadoPorId: true, revisadoAt: true },
          }),
        ).toMatchObject({ estado: 'APROBADA', revisadoPorId: adminId });
        const auditoria = await bd.auditLog.findFirstOrThrow({
          where: { accion: 'propuesta.aprobada', entidadId: p.propuestaId },
        });
        expect(auditoria).toMatchObject({
          actorId: adminId,
          antes: { estado: 'PENDIENTE' },
          despues: {
            agente: 'ASESOR',
            estado: 'APROBADA',
            promptVersionId: p.candidatoId,
            basePromptVersionId: p.baseId,
          },
        });
        // La activación queda auditada con la huella del texto, como la de un borrador.
        const activacion = await bd.auditLog.findFirstOrThrow({
          where: { accion: 'prompt.activado', entidadId: p.candidatoId },
        });
        expect(activacion.despues).toMatchObject({ estado: 'ACTIVA', huella: huella.huella });

        // Una propuesta revisada no se aprueba ni se rechaza otra vez.
        for (const accion of ['aprobar', 'rechazar']) {
          const otra = await enviar(
            'POST',
            `/admin-api/ia/propuestas/${p.propuestaId}/${accion}`,
            huella,
          );
          expect(otra.statusCode).toBe(409);
          expect(cuerpo(otra)).toMatchObject({ error: 'ya_revisada' });
        }
        const revisada = cuerpo<Record<string, unknown>>(
          await enviar('GET', `/admin-api/ia/propuestas/${p.propuestaId}`),
        );
        expect(revisada).toMatchObject({
          estado: 'APROBADA',
          vigencia: null,
          revisadoPor: 'Admin E2E',
        });

        // Volver atrás: el listado de prompts dice a cuál, y se vuelve con las dos que se vieron.
        const prompts = cuerpo<{
          activa: { id: string };
          anterior: { id: string; autor: string; archivadaAt: string | null } | null;
        }>(await enviar('GET', '/admin-api/ia/prompts?agente=ASESOR'));
        expect(prompts.activa.id).toBe(p.candidatoId);
        expect(prompts.anterior?.id).toBe(p.baseId);
        // El panel muestra quién la escribió y cuándo se retiró antes de volver a ella.
        expect(prompts.anterior?.autor).toBe('HUMANO');
        expect(typeof prompts.anterior?.archivadaAt).toBe('string');
        const cruzada = await enviar('POST', '/admin-api/ia/prompts/volver-atras', {
          agente: 'ASESOR',
          activaId: p.baseId,
          anteriorId: p.candidatoId,
        });
        expect(cruzada.statusCode).toBe(409);
        expect(cuerpo(cruzada)).toMatchObject({ error: 'version_cambio' });
        const vuelta = await enviar('POST', '/admin-api/ia/prompts/volver-atras', {
          agente: 'ASESOR',
          activaId: p.candidatoId,
          anteriorId: p.baseId,
        });
        expect(vuelta.statusCode).toBe(200);
        expect(cuerpo(vuelta)).toMatchObject({ id: p.baseId, estado: 'ACTIVA' });
        expect(
          await bd.agentConfig.findUniqueOrThrow({
            where: { agente: 'ASESOR' },
            select: { promptVersionId: true },
          }),
        ).toEqual({ promptVersionId: p.baseId });
        const vueltaAuditada = await bd.auditLog.findFirstOrThrow({
          where: { accion: 'prompt.vuelto_atras', entidadId: p.baseId },
        });
        expect(vueltaAuditada).toMatchObject({
          actorId: adminId,
          // La auditoría guarda lo que cambió: la versión es la de `entidadId`.
          antes: { estado: 'ARCHIVADA' },
          despues: { estado: 'ACTIVA' },
        });
        // La anterior ahora es la que se acaba de dejar: volver atrás deshace la última activación.
        const despues = cuerpo<{ anterior: { id: string } | null }>(
          await enviar('GET', '/admin-api/ia/prompts?agente=ASESOR'),
        );
        expect(despues.anterior?.id).toBe(p.candidatoId);
      });
    });

    it('no aprueba si cambió la base, un modelo, otro prompt o el set, ni con la medición vieja', async () => {
      await conApp(prisma, async (contexto) => {
        const { enviar, reautenticar, bd } = contexto;
        const p = await preparar(contexto);
        const huella = { huella: huellaPrompt(p.contenido) };
        await reautenticar();
        const aprobar = () =>
          enviar('POST', `/admin-api/ia/propuestas/${p.propuestaId}/aprobar`, huella);
        const vigencia = async () =>
          cuerpo<{ vigencia: unknown }>(
            await enviar('GET', `/admin-api/ia/propuestas/${p.propuestaId}`),
          ).vigencia;
        const esperaVencida = async (codigo: string) => {
          expect(await vigencia()).toMatchObject({ vigente: false, codigo });
          const respuesta = await aprobar();
          expect(respuesta.statusCode).toBe(409);
          expect(cuerpo(respuesta)).toMatchObject({ error: codigo });
        };

        // Otro modelo para un subagente: lo medido ya no dice cómo responde hoy.
        await bd.agentConfig.update({ where: { agente: 'REPUESTOS' }, data: { modelo: 'otro' } });
        await esperaVencida('medicion_vencida');
        await bd.agentConfig.update({
          where: { agente: 'REPUESTOS' },
          data: { modelo: 'modelo-repuestos' },
        });

        // Otro prompt activo para el asesor: la base cambió.
        const borrador = cuerpo<{ id: string }>(
          await enviar('POST', '/admin-api/ia/prompts', { agente: 'ASESOR', contenido: 'Otro' }),
        );
        await enviar('POST', `/admin-api/ia/prompts/${borrador.id}/activar`, {
          huella: huellaPrompt('Otro'),
        });
        await esperaVencida('base_cambio');
        const base = await bd.promptVersion.findUniqueOrThrow({
          where: { id: p.baseId },
          select: { contenido: true },
        });
        await enviar('POST', `/admin-api/ia/prompts/${p.baseId}/activar`, {
          huella: huellaPrompt(base.contenido),
        });
        expect(await vigencia()).toEqual({ vigente: true });

        // Otro set dorado.
        const corrida = await bd.evalRun.findUniqueOrThrow({
          where: { id: p.evalRunId },
          select: { resultados: true },
        });
        const resultados = corrida.resultados as Record<string, unknown>;
        await bd.evalRun.update({
          where: { id: p.evalRunId },
          data: { resultados: { ...resultados, huellaSet: 'f'.repeat(64) } },
        });
        await esperaVencida('medicion_vencida');
        await bd.evalRun.update({
          where: { id: p.evalRunId },
          data: { resultados: resultados as never },
        });

        // Un caso nuevo en la memoria (7.5): el asesor ya no responde como se midió.
        const vector = `[${new Array<number>(1536).fill(0.1).join(',')}]`;
        await bd.$executeRaw`
          INSERT INTO "SuccessCase" (id, consulta, respuesta, estado, modelo, vector)
          VALUES (gen_random_uuid(), 'Consulta de prueba', 'Respuesta de prueba de la memoria',
                  'ACTIVO', 'modelo-de-prueba', ${vector}::vector)`;
        await esperaVencida('medicion_vencida');
        await bd.successCase.deleteMany();
        expect(await vigencia()).toEqual({ vigente: true });

        // Una medición vieja.
        const creada = await bd.improvementProposal.findUniqueOrThrow({
          where: { id: p.propuestaId },
          select: { createdAt: true },
        });
        await bd.improvementProposal.update({
          where: { id: p.propuestaId },
          data: { createdAt: new Date(Date.now() - (VIGENCIA_MEDICION_DIAS + 1) * 86_400_000) },
        });
        await esperaVencida('medicion_vencida');
        await bd.improvementProposal.update({
          where: { id: p.propuestaId },
          data: { createdAt: creada.createdAt },
        });
        expect(await vigencia()).toEqual({ vigente: true });

        // Una base medida hace mucho (`--sin-base`): cuenta la medición más vieja, no la propuesta.
        const guardada = await bd.improvementProposal.findUniqueOrThrow({
          where: { id: p.propuestaId },
          select: { evidencia: true },
        });
        const evidencia = guardada.evidencia as Record<string, Record<string, unknown>>;
        const vieja = new Date(Date.now() - (VIGENCIA_MEDICION_DIAS + 1) * 86_400_000);
        await bd.improvementProposal.update({
          where: { id: p.propuestaId },
          data: {
            evidencia: {
              ...evidencia,
              metricas: { ...evidencia['metricas'], base: corridaDe(90, vieja) },
            } as never,
          },
        });
        await esperaVencida('medicion_vencida');
        await bd.improvementProposal.update({
          where: { id: p.propuestaId },
          data: { evidencia: evidencia as never },
        });

        // Una corrida a medias, o de otro agente, no es la medición del candidato.
        for (const cambio of [
          { total: SET_DORADO.length - 1 },
          { detenidaPorTope: true },
          { candidato: { agente: 'REPUESTOS' } },
        ]) {
          await bd.evalRun.update({
            where: { id: p.evalRunId },
            data: { resultados: { ...resultados, ...cambio } as never },
          });
          await esperaVencida('medicion_vencida');
        }
        await bd.evalRun.update({
          where: { id: p.evalRunId },
          data: { resultados: resultados as never },
        });
        expect(await vigencia()).toEqual({ vigente: true });

        // Una evidencia rota no tumba el detalle: sale vacía.
        await bd.improvementProposal.update({
          where: { id: p.propuestaId },
          data: { evidencia: { grupos: [{ patron: 1 }], metricas: { base: 'x' }, fuentes: 3 } },
        });
        expect(
          cuerpo(await enviar('GET', `/admin-api/ia/propuestas/${p.propuestaId}`)),
        ).toMatchObject({ grupos: [], metricas: null, fuentes: null, diagnostico: null });
        await bd.improvementProposal.update({
          where: { id: p.propuestaId },
          data: { evidencia: evidencia as never },
        });
        expect(await vigencia()).toEqual({ vigente: true });
        // Nada de lo anterior la publicó.
        expect(
          await bd.promptVersion.findUniqueOrThrow({
            where: { id: p.candidatoId },
            select: { estado: true },
          }),
        ).toEqual({ estado: 'PROPUESTA' });
      });
    });

    it('rechazar la descarta sin reautenticación y su prompt ya no se activa', async () => {
      await conApp(prisma, async (contexto) => {
        const { enviar, reautenticar, bd, adminId } = contexto;
        const p = await preparar(contexto);

        expect(
          (await enviar('POST', `/admin-api/ia/propuestas/${NO_EXISTE}/rechazar`)).statusCode,
        ).toBe(404);
        expect((await enviar('GET', `/admin-api/ia/propuestas/${NO_EXISTE}`)).statusCode).toBe(404);
        expect((await enviar('GET', '/admin-api/ia/propuestas/no-es-uuid')).statusCode).toBe(400);
        expect((await enviar('GET', '/admin-api/ia/propuestas?estado=NADA')).statusCode).toBe(400);

        const rechazada = await enviar(
          'POST',
          `/admin-api/ia/propuestas/${p.propuestaId}/rechazar`,
        );
        expect(rechazada.statusCode).toBe(200);
        expect(cuerpo(rechazada)).toMatchObject({ estado: 'RECHAZADA' });
        expect(
          await bd.improvementProposal.findUniqueOrThrow({
            where: { id: p.propuestaId },
            select: { estado: true, revisadoPorId: true },
          }),
        ).toEqual({ estado: 'RECHAZADA', revisadoPorId: adminId });
        expect(
          await bd.promptVersion.findUniqueOrThrow({
            where: { id: p.candidatoId },
            select: { estado: true },
          }),
        ).toEqual({ estado: 'DESCARTADA' });
        expect(
          await bd.auditLog.findFirstOrThrow({
            where: { accion: 'propuesta.rechazada', entidadId: p.propuestaId },
            select: { actorId: true, despues: true },
          }),
        ).toMatchObject({ actorId: adminId, despues: { estado: 'RECHAZADA' } });

        await reautenticar();
        const activar = await enviar('POST', `/admin-api/ia/prompts/${p.candidatoId}/activar`, {
          huella: huellaPrompt(p.contenido),
        });
        expect(cuerpo(activar)).toMatchObject({ error: 'descartada' });
        const aprobar = await enviar('POST', `/admin-api/ia/propuestas/${p.propuestaId}/aprobar`, {
          huella: huellaPrompt(p.contenido),
        });
        expect(cuerpo(aprobar)).toMatchObject({ error: 'ya_revisada' });
        // La base sigue activa: rechazar no cambia lo que la IA dice.
        expect(
          await bd.promptVersion.findUniqueOrThrow({
            where: { id: p.baseId },
            select: { estado: true },
          }),
        ).toEqual({ estado: 'ACTIVA' });
        const listado = cuerpo<{ filas: unknown[]; pendientes: number }>(
          await enviar('GET', '/admin-api/ia/propuestas?estado=RECHAZADA'),
        );
        expect(listado).toMatchObject({ pendientes: 0 });
        expect(listado.filas).toHaveLength(1);
      });
    });
  },
);
