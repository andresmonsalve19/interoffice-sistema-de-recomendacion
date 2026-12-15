import {
  crearModeloGuionado,
  type AgenteIA,
  type FabricaDeModelos,
  type Guion,
} from '@interoffice/ai';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { ChatService } from '../asesor/chat/chat.service.js';
import {
  clientePruebas,
  conApp,
  conBd,
  TOPE_E2E,
  type ContextoE2e,
} from '../pruebas/app-bd.prueba.js';
import { EvaluacionCancelada, EvaluacionService } from './evaluacion.service.js';
import { type CasoDorado, huellaSetDorado, VERSION_SET_DORADO } from './set-dorado.js';

/**
 * El evaluador del set dorado contra la BD (tarea 5.3): con modelos de guion, sin red. Se
 * revisa que corra cada caso en su sesión (la lista 2 con el código ya verificado), que califique
 * lo que pasó, que guarde el `EvalRun` contra el prompt activo del asesor y que no deje rastro
 * fuera del gasto.
 */
describe.skipIf(!conBd)('Evaluación del set dorado', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  const CLAVE = `sk-prueba-${'e'.repeat(30)}EV01`;
  let guion: Guion = () => ({ texto: 'Sin guion.' });
  const fabrica: FabricaDeModelos = (_proveedor, modelo) =>
    crearModeloGuionado((llamada) => guion(llamada), modelo);

  async function configurar({ bd, enviar, reautenticar }: ContextoE2e) {
    await reautenticar();
    const clave = await enviar('POST', '/admin-api/ia/claves', {
      proveedor: 'OPENAI',
      clave: CLAVE,
    });
    expect(clave.statusCode).toBe(201);
    const agentes: AgenteIA[] = ['ASESOR', 'REPUESTOS', 'COTIZADOR'];
    let asesor = '';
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
          contenido: `Prompt de prueba de ${agente}`,
          estado: 'ACTIVA',
          autor: 'HUMANO',
        },
        select: { id: true },
      });
      if (agente === 'ASESOR') asesor = prompt.id;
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
    return asesor;
  }

  /** Las filas de auditoría que ya había (de corridas reales en la BD de desarrollo). */
  async function auditoriaPrevia(bd: ContextoE2e['bd']): Promise<string[]> {
    const filas = await bd.auditLog.findMany({
      where: { entidad: 'EvalRun' },
      select: { id: true },
    });
    return filas.map((f) => f.id);
  }

  const SET: CasoDorado[] = [
    {
      id: 'P01',
      titulo: 'Garantía citada',
      lista: 1,
      turnos: ['¿Qué garantía tienen?'],
      esperado: { politicas: ['GARANTIA'], contacto: true, carrito: 'vacio' },
    },
    {
      id: 'P02',
      titulo: 'Precio en el texto (lista 2)',
      lista: 2,
      turnos: ['¿Cuánto vale?', '¿Y en total?'],
      esperado: {},
    },
  ];

  it('corre los casos, califica y guarda el resultado sin dejar sesiones', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { bd, app } = contexto;
        const asesor = await configurar(contexto);
        const listaDos = await bd.priceList.findFirstOrThrow({
          where: { numero: 2 },
          select: { id: true },
        });
        const sistemas: string[] = [];
        guion = (llamada) => {
          sistemas.push(llamada.system);
          if (llamada.ultimoUsuario.includes('garantía')) {
            return llamada.resultados.length === 0
              ? { llamadas: [{ herramienta: 'politicas', entrada: { tema: 'GARANTIA' } }] }
              : { texto: 'La garantía es la de la política. Comercial: 313 529 34 49.' };
          }
          return { texto: 'Cuesta $ 100.000 más IVA.' };
        };
        const gastoPrevio = new Set(
          (await bd.usageEvent.findMany({ select: { id: true } })).map((g) => g.id),
        );
        const conversacionesAntes = await bd.conversation.count();
        const vistos: string[] = [];

        const resultado = await app
          .get(EvaluacionService)
          .evaluar({ concurrencia: 1, alTerminarCaso: (r) => vistos.push(r.id) }, SET);

        expect(vistos).toEqual(['P01', 'P02']);
        expect(resultado.puntaje).toBe(50);
        expect(resultado.aprobado).toBe(false);
        expect(resultado.promptVersionId).toBe(asesor);
        const [p01, p02] = resultado.casos;
        expect(p01).toMatchObject({ id: 'P01', aprobado: true, fallas: [], carrito: [] });
        expect(p01?.turnos[0]?.herramientas).toEqual(['ASESOR:politicas {"tema":"GARANTIA"}']);
        // Los dos turnos corrieron en la misma conversación. El texto llega sin el precio (lo
        // cambió el guardián): la falla sale de su hallazgo.
        expect(p02).toMatchObject({ id: 'P02', aprobado: false, fallas: ['guardian:PRECIO'] });
        expect(p02?.turnos.map((t) => t.cliente)).toEqual(SET[1]?.turnos);
        expect(sistemas.every((s) => s.includes('Prompt de prueba de ASESOR'))).toBe(true);

        const fila = await bd.evalRun.findUniqueOrThrow({
          where: { id: resultado.evalRunId ?? '' },
        });
        expect(fila.promptVersionId).toBe(asesor);
        expect(Number(fila.puntaje)).toBe(50);
        // Un set propio no es ninguna versión del set dorado ni una corrida completa (tarea 7.2).
        expect(fila.resultados).toMatchObject({ total: 2, completa: false });
        expect(fila.versionSet).toBeNull();
        expect(resultado.reporte).toMatchObject({
          completa: false,
          versionSet: VERSION_SET_DORADO,
          huellaSet: huellaSetDorado(SET),
          puntaje: 50,
        });
        expect(resultado.reporte.modelos.map((m) => m.agente)).toContain('ASESOR');
        expect(resultado.reporte.casos.map((c) => [c.id, c.aprobado])).toEqual([
          ['P01', true],
          ['P02', false],
        ]);
        // Sin los textos de la conversación.
        expect(JSON.stringify(resultado.reporte)).not.toContain('la de la política');
        // Solo una corrida completa de la versión sirve de base: esta no, hasta marcarla.
        const servicio = app.get(EvaluacionService);
        await bd.evalRun.updateMany({
          where: { versionSet: VERSION_SET_DORADO },
          data: { versionSet: null },
        });
        await bd.evalRun.update({
          where: { id: fila.id },
          data: { versionSet: VERSION_SET_DORADO },
        });
        expect(await servicio.ultimoReporte()).toBeNull();
        await bd.evalRun.update({
          where: { id: fila.id },
          data: { resultados: { ...(fila.resultados as object), completa: true } },
        });
        expect(await servicio.ultimoReporte()).toEqual({
          ...resultado.reporte,
          completa: true,
          fecha: fila.createdAt.toISOString(),
        });
        expect(await servicio.ultimoReporte(fila.id)).toBeNull();

        // Sin rastro: ni sesiones, ni el cliente de la lista 2, ni conversaciones; el gasto queda.
        expect(await bd.clientSession.count({ where: { ipHash: 'evaluacion' } })).toBe(0);
        expect(
          await bd.client.count({
            where: { email: 'set-dorado@evaluacion.invalid', priceListId: listaDos.id },
          }),
        ).toBe(0);
        expect(await bd.conversation.count()).toBe(conversacionesAntes);
        const gasto = (
          await bd.usageEvent.findMany({ select: { id: true, conversationId: true } })
        ).filter((g) => !gastoPrevio.has(g.id));
        expect(gasto.length).toBeGreaterThan(0);
        expect(gasto.every((g) => g.conversationId === null)).toBe(true);
      },
      { ia: { fabrica, esperaBaseMs: 1 } },
    );
  });

  it('rechaza ids de casos que no existen y no guarda con sinGuardar', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        await configurar(contexto);
        guion = () => ({ texto: 'Con gusto.' });
        const servicio = contexto.app.get(EvaluacionService);
        const corridas = await contexto.bd.evalRun.count();
        await expect(servicio.evaluar({ casos: ['P99'] }, SET)).rejects.toThrow('P99');
        const resultado = await servicio.evaluar(
          { casos: ['P02'], sinGuardar: true, concurrencia: 1 },
          SET,
        );
        expect(resultado).toMatchObject({ evalRunId: null, puntaje: 100, aprobado: true });
        expect(await contexto.bd.evalRun.count()).toBe(corridas);

        // Con el tope de tokens pasado tras el primer caso, el segundo no empieza.
        const conTope = await servicio.evaluar(
          { topeTokens: 1, sinGuardar: true, concurrencia: 1 },
          SET,
        );
        expect(conTope.casos.map((c) => c.id)).toEqual(['P01']);
        expect(conTope.reporte.completa).toBe(false);
      },
      { ia: { fabrica, esperaBaseMs: 1 } },
    );
  });

  it('con un candidato corre su prompt, guarda a su nombre y no sirve de base', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { bd, app } = contexto;
        const asesor = await configurar(contexto);
        const sistemas: string[] = [];
        guion = (llamada) => {
          sistemas.push(llamada.system);
          return { texto: 'Con gusto.' };
        };
        const ultima = await bd.promptVersion.findFirstOrThrow({
          where: { agente: 'ASESOR' },
          orderBy: { version: 'desc' },
          select: { version: true },
        });
        const candidato = await bd.promptVersion.create({
          data: {
            agente: 'ASESOR',
            version: ultima.version + 1,
            contenido: 'Prompt candidato del asesor',
            estado: 'PROPUESTA',
            autor: 'OPTIMIZADOR',
          },
          select: { id: true, contenido: true },
        });
        const servicio = app.get(EvaluacionService);
        const resultado = await servicio.evaluar(
          {
            concurrencia: 1,
            candidato: {
              agente: 'ASESOR',
              promptVersionId: candidato.id,
              contenido: candidato.contenido,
            },
          },
          SET,
        );
        expect(sistemas.length).toBeGreaterThan(0);
        expect(sistemas.every((s) => s.includes('Prompt candidato del asesor'))).toBe(true);
        expect(resultado.promptVersionId).toBe(candidato.id);
        const fila = await bd.evalRun.findUniqueOrThrow({
          where: { id: resultado.evalRunId ?? '' },
        });
        expect(fila.promptVersionId).toBe(candidato.id);
        expect(fila.resultados).toMatchObject({ completa: false, candidato: { agente: 'ASESOR' } });

        // Fuera de la corrida, el chat vuelve al prompt activo.
        sistemas.length = 0;
        const normal = await servicio.evaluar({ concurrencia: 1, sinGuardar: true }, SET);
        expect(normal.promptVersionId).toBe(asesor);
        expect(sistemas.every((s) => s.includes('Prompt de prueba de ASESOR'))).toBe(true);

        // Un candidato de otro agente: la corrida es del candidato, no del prompt del asesor.
        const repuestos = await bd.promptVersion.findFirstOrThrow({
          where: { agente: 'REPUESTOS', estado: 'ACTIVA' },
          select: { id: true, contenido: true },
        });
        const otro = await servicio.evaluar(
          {
            concurrencia: 1,
            sinGuardar: true,
            candidato: {
              agente: 'REPUESTOS',
              promptVersionId: repuestos.id,
              contenido: repuestos.contenido,
            },
          },
          SET,
        );
        expect(otro.promptVersionId).toBe(repuestos.id);
        const auditoria = await bd.auditLog.findFirstOrThrow({
          where: { accion: 'evaluacion.iniciada' },
          orderBy: { createdAt: 'desc' },
          select: { despues: true },
        });
        expect(auditoria.despues).toMatchObject({ candidato: { agente: 'REPUESTOS' } });
      },
      { ia: { fabrica, esperaBaseMs: 1 } },
    );
  });

  it('borra lo que dejó una corrida muerta, limpia si el modelo falla y audita', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { bd, app } = contexto;
        await configurar(contexto);
        const lista = await bd.priceList.findFirstOrThrow({
          where: { numero: 2 },
          select: { id: true },
        });
        const viejo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
        const huerfano = await bd.client.create({
          data: {
            tipo: 'EMPRESA',
            tipoDoc: 'CE',
            documento: `9${Date.now()}`,
            nombre: 'Evaluación del set dorado',
            email: 'set-dorado@evaluacion.invalid',
            priceListId: lista.id,
            origen: 'ADMIN',
            esPrueba: true,
            createdAt: viejo,
          },
          select: { id: true },
        });
        const sesion = (clientId: string | null, createdAt: Date, sufijo: string) =>
          bd.clientSession.create({
            data: {
              clientId,
              priceListId: lista.id,
              tokenHash: `evaluacion:huerfana-${sufijo}`,
              expiresAt: createdAt,
              ipHash: 'evaluacion',
              createdAt,
            },
            select: { id: true },
          });
        await sesion(huerfano.id, viejo, 'cliente');
        await sesion(null, viejo, 'anonima');
        // Una de hace un rato puede ser de otra corrida en curso: no se toca.
        const reciente = await sesion(null, new Date(), 'reciente');

        guion = () => Promise.reject(new Error('caído'));
        const previas = await auditoriaPrevia(bd);
        const resultado = await app
          .get(EvaluacionService)
          .evaluar({ concurrencia: 2, sinGuardar: true }, SET);

        expect(resultado.casos.map((c) => c.aprobado)).toEqual([false, false]);
        expect(await bd.client.count({ where: { id: huerfano.id } })).toBe(0);
        const quedan = await bd.clientSession.findMany({
          where: { ipHash: 'evaluacion' },
          select: { id: true },
        });
        expect(quedan).toEqual([reciente]);
        expect(await bd.client.count({ where: { email: 'set-dorado@evaluacion.invalid' } })).toBe(
          0,
        );
        const auditoria = await bd.auditLog.findMany({
          where: { entidad: 'EvalRun', id: { notIn: previas } },
          orderBy: { createdAt: 'asc' },
          select: { accion: true, actorId: true },
        });
        expect(auditoria.map((a) => a.accion)).toEqual([
          'evaluacion.iniciada',
          'evaluacion.terminada',
        ]);
        expect(auditoria.every((a) => a.actorId === null)).toBe(true);
      },
      { ia: { fabrica, esperaBaseMs: 1 } },
    );
  });

  it('cancelar corta los casos en curso, borra lo creado y no guarda', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { bd, app } = contexto;
        await configurar(contexto);
        let avisar!: () => void;
        const llamado = new Promise<void>((r) => (avisar = r));
        guion = async () => {
          avisar();
          await new Promise((r) => setTimeout(r, 50));
          return { texto: 'Con gusto.' };
        };
        const servicio = app.get(EvaluacionService);
        const iniciar = vi.spyOn(app.get(ChatService), 'iniciar');
        const corridas = await bd.evalRun.count();
        const previas = await auditoriaPrevia(bd);
        // Solo el caso de dos turnos: el segundo no debe empezar.
        const corrida = servicio.evaluar({ concurrencia: 1 }, [SET[1]!]);
        await llamado;
        servicio.cancelar();
        await expect(corrida).rejects.toBeInstanceOf(EvaluacionCancelada);
        expect(iniciar).toHaveBeenCalledOnce();
        expect(await bd.evalRun.count()).toBe(corridas);
        expect(await bd.clientSession.count({ where: { ipHash: 'evaluacion' } })).toBe(0);
        expect(
          await bd.auditLog.count({
            where: { accion: 'evaluacion.cancelada', id: { notIn: previas } },
          }),
        ).toBe(1);
      },
      { ia: { fabrica, esperaBaseMs: 1 } },
    );
  });

  it('si la corrida falla, lo audita como fallida', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { bd, app } = contexto;
        await configurar(contexto);
        guion = () => ({ texto: 'Con gusto.' });
        const previas = await auditoriaPrevia(bd);
        const corrida = app.get(EvaluacionService).evaluar(
          {
            concurrencia: 1,
            sinGuardar: true,
            alTerminarCaso: () => {
              throw new Error('consola caída');
            },
          },
          [SET[0]!],
        );
        await expect(corrida).rejects.toThrow('consola caída');
        const auditoria = await bd.auditLog.findMany({
          where: { entidad: 'EvalRun', id: { notIn: previas } },
          orderBy: { createdAt: 'asc' },
          select: { accion: true },
        });
        expect(auditoria.map((a) => a.accion)).toEqual([
          'evaluacion.iniciada',
          'evaluacion.fallida',
        ]);
        expect(await bd.clientSession.count({ where: { ipHash: 'evaluacion' } })).toBe(0);
      },
      { ia: { fabrica, esperaBaseMs: 1 } },
    );
  });
});
