import {
  crearModeloGuionado,
  type FabricaDeModelos,
  type Guion,
  type LlamadaVista,
} from '@interoffice/ai';
import { afterAll, describe, expect, it } from 'vitest';
import { TEXTO_SUPRIMIDO } from '../clientes/clientes.service.js';
import {
  clientePruebas,
  conApp,
  conBd,
  TOPE_E2E,
  type ContextoE2e,
} from '../pruebas/app-bd.prueba.js';
import { EvaluadorService, type OpcionesEvaluador } from './evaluador.service.js';

/**
 * El evaluador asíncrono contra la BD (tarea 7.1): con un modelo de guion, sin red. Las
 * conversaciones de la prueba tienen más de un año, y la ventana y la inactividad se ajustan a
 * eso: así la pasada no toma las conversaciones de la BD de desarrollo.
 */
describe.skipIf(!conBd)('Evaluador asíncrono', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  const DIA = 24 * 60 * 60_000;
  const HACE = (dias: number, minutos = 0) => new Date(Date.now() - dias * DIA + minutos * 60_000);
  const CLAVE = `sk-prueba-${'e'.repeat(30)}EV02`;
  const llamadas: LlamadaVista[] = [];
  let guion: Guion = () => ({ texto: 'Sin guion.' });
  const fabrica: FabricaDeModelos = (_proveedor, modelo) =>
    crearModeloGuionado((llamada) => {
      llamadas.push(llamada);
      return guion(llamada);
    }, modelo);
  const evaluador: Partial<OpcionesEvaluador> = {
    inactividadMs: 300 * DIA,
    ventanaMs: 500 * DIA,
    lote: 50,
    concurrencia: 1,
  };
  const opciones = { ia: { fabrica, esperaBaseMs: 1 }, evaluador };

  const CRITERIOS = [
    'entendimiento',
    'pertinencia',
    'completitud',
    'exactitud',
    'politicas',
    'claridad',
    'eficiencia',
  ] as const;

  function calificacion(puntajes: Partial<Record<(typeof CRITERIOS)[number], number>> = {}) {
    return JSON.stringify({
      criterios: Object.fromEntries(
        CRITERIOS.map((c) => [c, { puntaje: puntajes[c] ?? 4, motivo: `Motivo de ${c}.` }]),
      ),
      senales: { preguntasRepetidas: false, abandono: true },
      resumen: 'Buscaba una silla ergonómica y no cotizó.',
    });
  }

  async function configurar({ bd, enviar, reautenticar }: ContextoE2e) {
    llamadas.length = 0;
    await reautenticar();
    const clave = await enviar('POST', '/admin-api/ia/claves', {
      proveedor: 'OPENAI',
      clave: CLAVE,
    });
    expect(clave.statusCode).toBe(201);
    await bd.agentConfig.deleteMany({ where: { agente: 'EVALUADOR' } });
    await bd.promptVersion.updateMany({
      where: { agente: 'EVALUADOR', estado: 'ACTIVA' },
      data: { estado: 'ARCHIVADA' },
    });
    const ultima = await bd.promptVersion.findFirst({
      where: { agente: 'EVALUADOR' },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    const prompt = await bd.promptVersion.create({
      data: {
        agente: 'EVALUADOR',
        version: (ultima?.version ?? 0) + 1,
        contenido: 'Prompt de prueba del evaluador',
        estado: 'ACTIVA',
        autor: 'HUMANO',
      },
      select: { id: true },
    });
    await bd.agentConfig.create({
      data: {
        agente: 'EVALUADOR',
        proveedor: 'OPENAI',
        modelo: 'modelo-evaluador',
        maxTokens: 400,
        promptVersionId: prompt.id,
      },
    });
    return prompt.id;
  }

  /**
   * Una conversación de hace `dias` días: el cliente pide, el asesor busca y recomienda con
   * precio, el cliente vota 👎. Sin sesión, salvo que se dé.
   */
  async function conversacion(
    bd: ContextoE2e['bd'],
    {
      dias = 400,
      sesion = null as string | null,
      textoCliente = 'Busco una silla ergonómica',
    } = {},
  ) {
    const fecha = HACE(dias);
    const conv = await bd.conversation.create({
      data: { priceListNumero: 1, clientSessionId: sesion, createdAt: fecha, updatedAt: fecha },
      select: { id: true },
    });
    await bd.message.create({
      data: { conversationId: conv.id, rol: 'USUARIO', contenido: textoCliente, createdAt: fecha },
    });
    const respuesta = await bd.message.create({
      data: {
        conversationId: conv.id,
        rol: 'ASISTENTE',
        contenido: 'Le recomiendo la silla Atlas.',
        createdAt: HACE(dias, 1),
        toolCalls: {
          mensajes: [
            {
              role: 'assistant',
              content: [
                { type: 'tool-call', toolCallId: 'a', toolName: 'buscar_productos', input: {} },
                { type: 'tool-call', toolCallId: 'b', toolName: 'precio_para_cliente', input: {} },
              ],
            },
          ],
          subagentes: [],
          guardian: ['PLAZO'],
        },
      },
      select: { id: true },
    });
    await bd.feedback.create({
      data: { conversationId: conv.id, messageId: respuesta.id, valor: 'DOWN' },
    });
    return conv.id;
  }

  /** Lo mismo que hace la pasada, con las tomas de la BD de desarrollo filtradas. */
  async function pasada(app: ContextoE2e['app'], ids: string[]) {
    const resultado = await app.get(EvaluadorService).pasada();
    return {
      ...resultado,
      conversaciones: resultado.conversaciones.filter((c) => ids.includes(c.conversacionId)),
    };
  }

  it('califica la conversación terminada, guarda la rúbrica y no cuenta en el cupo', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { bd, app } = contexto;
        const promptId = await configurar(contexto);
        guion = () => ({ texto: calificacion({ exactitud: 2 }) });
        const id = await conversacion(bd);
        const antes = await bd.conversation.findUniqueOrThrow({
          where: { id },
          select: { updatedAt: true },
        });

        const resultado = await pasada(app, [id]);

        expect(resultado.omitida).toBeNull();
        expect(resultado.conversaciones).toEqual([{ conversacionId: id, resultado: 'CALIFICADA' }]);
        const nuestras = llamadas.filter((l) => l.ultimoUsuario.includes('Busco una silla'));
        expect(nuestras).toHaveLength(1);
        expect(nuestras[0]?.system).toBe('Prompt de prueba del evaluador');
        expect(nuestras[0]?.ultimoUsuario).toContain('(herramientas: buscar_productos');
        const evaluacion = await bd.conversationEval.findUniqueOrThrow({
          where: { conversationId: id },
        });
        expect(evaluacion).toMatchObject({
          estado: 'CALIFICADA',
          exactitud: 2,
          entendimiento: 4,
          intentos: 0,
          tomadaAt: null,
          error: null,
          promptVersionId: promptId,
          proveedor: 'OPENAI',
          modelo: 'modelo-evaluador',
        });
        // (6·4 + 2) / 35 · 100 = 74,29
        expect(evaluacion.puntaje?.toFixed(2)).toBe('74.29');
        expect(evaluacion.motivos).toMatchObject({ exactitud: 'Motivo de exactitud.' });
        expect(evaluacion.senales).toEqual({
          votosPositivos: 0,
          votosNegativos: 1,
          cotizacion: false,
          turnosCliente: 1,
          turnosHastaRecomendar: 1,
          noEncontre: 0,
          interrumpidas: 0,
          guardian: { PLAZO: 1 },
          preguntasRepetidas: false,
          abandono: true,
          fallas: ['exactitud'],
        });
        const conv = await bd.conversation.findUniqueOrThrow({
          where: { id },
          select: { puntaje: true, resumen: true, updatedAt: true },
        });
        expect(conv.puntaje?.toFixed(2)).toBe('74.29');
        expect(conv.resumen).toBe('Buscaba una silla ergonómica y no cotizó.');
        // La «última actividad» del panel no cambia por calificarla.
        expect(conv.updatedAt).toEqual(antes.updatedAt);

        // El gasto queda medido en la conversación, pero no es del cupo del cliente.
        const uso = await bd.usageEvent.findMany({
          where: { conversationId: id },
          select: { agente: true },
        });
        expect(uso).toEqual([{ agente: 'EVALUADOR' }]);
        const [cupo] = await bd.$queryRaw<{ tokens: bigint | null }[]>`
          SELECT sum(u."tokensIn" + u."tokensOut") AS tokens FROM "UsageEvent" u
          WHERE u."conversationId" = ${id}::uuid
            AND u.agente IN ('ASESOR', 'REPUESTOS', 'COTIZADOR', 'GUARDIAN')`;
        expect(cupo?.tokens ?? null).toBeNull();

        // Sin mensajes nuevos, la siguiente pasada no la vuelve a calificar.
        llamadas.length = 0;
        expect((await pasada(app, [id])).conversaciones).toEqual([]);
        expect(llamadas.filter((l) => l.ultimoUsuario.includes('Busco una silla'))).toEqual([]);
      },
      opciones,
    );
  });

  it('no toma las conversaciones activas, las viejas ni las que no tienen respuesta', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { bd, app } = contexto;
        await configurar(contexto);
        guion = () => ({ texto: calificacion() });
        const reciente = await conversacion(bd, { dias: 100 });
        const vieja = await conversacion(bd, { dias: 600 });
        const fecha = HACE(400);
        const sinRespuesta = await bd.conversation.create({
          data: { priceListNumero: 1, createdAt: fecha, updatedAt: fecha },
          select: { id: true },
        });
        await bd.message.create({
          data: {
            conversationId: sinRespuesta.id,
            rol: 'USUARIO',
            contenido: 'Hola',
            createdAt: fecha,
          },
        });
        const suprimida = await conversacion(bd, { textoCliente: TEXTO_SUPRIMIDO });

        const resultado = await pasada(app, [reciente, vieja, sinRespuesta.id, suprimida]);

        expect(resultado.conversaciones).toEqual([]);
        expect(
          await bd.conversationEval.count({
            where: { conversationId: { in: [reciente, vieja, sinRespuesta.id, suprimida] } },
          }),
        ).toBe(0);
      },
      opciones,
    );
  });

  it('oculta al proveedor el correo y los números del cliente, salvo los códigos', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { bd, app } = contexto;
        await configurar(contexto);
        const producto = await bd.product.findFirstOrThrow({
          where: { activo: true, codigo: { not: null } },
          select: { codigo: true },
        });
        guion = () => ({ texto: calificacion() });
        const id = await conversacion(bd, {
          textoCliente: `Soy pepa@correo.co, cédula 1234567890, quiero el ${producto.codigo}`,
        });

        await pasada(app, [id]);

        const vista = llamadas.find((l) => l.ultimoUsuario.includes('quiero el'));
        expect(vista?.ultimoUsuario).not.toContain('pepa@correo.co');
        expect(vista?.ultimoUsuario).not.toContain('1234567890');
        expect(vista?.ultimoUsuario).toContain(producto.codigo!);
      },
      opciones,
    );
  });

  it('una respuesta inválida queda FALLIDA y se reintenta solo tras la espera', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { bd, app } = contexto;
        await configurar(contexto);
        guion = () => ({ texto: 'No sé calificar esto.' });
        const id = await conversacion(bd);

        expect((await pasada(app, [id])).conversaciones).toEqual([
          { conversacionId: id, resultado: 'FALLIDA' },
        ]);
        const fallida = await bd.conversationEval.findUniqueOrThrow({
          where: { conversationId: id },
        });
        expect(fallida).toMatchObject({
          estado: 'FALLIDA',
          intentos: 1,
          error: 'RESPUESTA_INVALIDA',
          puntaje: null,
        });
        expect(fallida.hastaMensajeAt).not.toBeNull();

        // Antes de la espera no se reintenta.
        expect((await pasada(app, [id])).conversaciones).toEqual([]);

        // Pasada la espera, sí; y al calificar, la cuenta vuelve a cero.
        await bd.$executeRaw`
          UPDATE "ConversationEval" SET "updatedAt" = now() - interval '2 hours'
          WHERE "conversationId" = ${id}::uuid`;
        guion = () => ({ texto: calificacion() });
        expect((await pasada(app, [id])).conversaciones).toEqual([
          { conversacionId: id, resultado: 'CALIFICADA' },
        ]);
        expect(
          await bd.conversationEval.findUniqueOrThrow({
            where: { conversationId: id },
            select: { estado: true, intentos: true },
          }),
        ).toEqual({ estado: 'CALIFICADA', intentos: 0 });
      },
      opciones,
    );
  });

  it('tras tres intentos fallidos no se reintenta hasta que llegue otro mensaje', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { bd, app } = contexto;
        await configurar(contexto);
        guion = () => ({ texto: 'nada' });
        const id = await conversacion(bd);
        const envejecer = () => bd.$executeRaw`
          UPDATE "ConversationEval" SET "updatedAt" = now() - interval '2 hours'
          WHERE "conversationId" = ${id}::uuid`;
        for (let i = 0; i < 3; i++) {
          expect((await pasada(app, [id])).conversaciones).toHaveLength(1);
          await envejecer();
        }
        expect((await pasada(app, [id])).conversaciones).toEqual([]);
        expect(
          (await bd.conversationEval.findUniqueOrThrow({ where: { conversationId: id } })).intentos,
        ).toBe(3);

        // Otro mensaje (también viejo) la vuelve candidata, con la cuenta desde uno.
        await bd.message.create({
          data: { conversationId: id, rol: 'USUARIO', contenido: 'Gracias', createdAt: HACE(399) },
        });
        expect((await pasada(app, [id])).conversaciones).toEqual([
          { conversacionId: id, resultado: 'FALLIDA' },
        ]);
        expect(
          (await bd.conversationEval.findUniqueOrThrow({ where: { conversationId: id } })).intentos,
        ).toBe(1);
      },
      opciones,
    );
  });

  it('un mensaje nuevo después de calificarla pide calificarla otra vez', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { bd, app } = contexto;
        await configurar(contexto);
        guion = () => ({ texto: calificacion() });
        const id = await conversacion(bd);
        await pasada(app, [id]);

        await bd.message.create({
          data: {
            conversationId: id,
            rol: 'USUARIO',
            contenido: 'Otra cosa',
            createdAt: HACE(399),
          },
        });
        guion = () => ({ texto: calificacion({ claridad: 1 }) });
        expect((await pasada(app, [id])).conversaciones).toEqual([
          { conversacionId: id, resultado: 'CALIFICADA' },
        ]);
        const evaluacion = await bd.conversationEval.findUniqueOrThrow({
          where: { conversationId: id },
        });
        expect(evaluacion.claridad).toBe(1);
        expect((evaluacion.senales as { turnosCliente: number }).turnosCliente).toBe(2);
      },
      opciones,
    );
  });

  it('si la conversación se suprime mientras se califica, se descarta la calificación', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { bd, app, enviar } = contexto;
        await configurar(contexto);
        const lista = await bd.priceList.findFirstOrThrow({
          where: { numero: 1 },
          select: { id: true },
        });
        const cliente = await bd.client.create({
          data: {
            tipo: 'PERSONA_NATURAL',
            tipoDoc: 'CC',
            origen: 'ADMIN',
            documento: '9000000777',
            nombre: 'Cliente de la prueba del evaluador',
            email: 'evaluador@ejemplo.co',
            priceListId: lista.id,
            esPrueba: true,
          },
          select: { id: true },
        });
        const sesion = await bd.clientSession.create({
          data: {
            clientId: cliente.id,
            priceListId: lista.id,
            tokenHash: 'e2e-evaluador'.padEnd(64, '0'),
            expiresAt: new Date(Date.now() + 60_000),
            ipHash: 'x',
          },
          select: { id: true },
        });
        const id = await conversacion(bd, { sesion: sesion.id });
        guion = async () => {
          // El admin suprime al cliente mientras el modelo califica.
          const borrado = await enviar('DELETE', `/admin-api/clientes/${cliente.id}`);
          expect(borrado.statusCode).toBe(204);
          return { texto: calificacion() };
        };

        expect((await pasada(app, [id])).conversaciones).toEqual([
          { conversacionId: id, resultado: 'CAMBIO' },
        ]);
        const evaluacion = await bd.conversationEval.findUniqueOrThrow({
          where: { conversationId: id },
        });
        expect(evaluacion).toMatchObject({ estado: 'FALLIDA', puntaje: null, motivos: null });
        const conv = await bd.conversation.findUniqueOrThrow({
          where: { id },
          select: { puntaje: true, resumen: true },
        });
        expect(conv).toEqual({ puntaje: null, resumen: null });
        // Ya suprimida, no se vuelve a tomar.
        expect((await pasada(app, [id])).conversaciones).toEqual([]);
      },
      opciones,
    );
  });

  it('suprimir al cliente borra los motivos de una calificación ya guardada', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { bd, app, enviar } = contexto;
        await configurar(contexto);
        const lista = await bd.priceList.findFirstOrThrow({
          where: { numero: 1 },
          select: { id: true },
        });
        const cliente = await bd.client.create({
          data: {
            tipo: 'PERSONA_NATURAL',
            tipoDoc: 'CC',
            origen: 'ADMIN',
            documento: '9000000778',
            nombre: 'Otro cliente de la prueba',
            email: 'evaluador2@ejemplo.co',
            priceListId: lista.id,
            esPrueba: true,
          },
          select: { id: true },
        });
        const sesion = await bd.clientSession.create({
          data: {
            clientId: cliente.id,
            priceListId: lista.id,
            tokenHash: 'e2e-evaluador-2'.padEnd(64, '0'),
            expiresAt: new Date(Date.now() + 60_000),
            ipHash: 'x',
          },
          select: { id: true },
        });
        const id = await conversacion(bd, { sesion: sesion.id });
        guion = () => ({ texto: calificacion() });
        await pasada(app, [id]);

        const borrado = await enviar('DELETE', `/admin-api/clientes/${cliente.id}`);
        expect(borrado.statusCode).toBe(204);

        const evaluacion = await bd.conversationEval.findUniqueOrThrow({
          where: { conversationId: id },
          select: { motivos: true, puntaje: true },
        });
        expect(evaluacion.motivos).toBeNull();
        expect(evaluacion.puntaje).not.toBeNull();
        const conv = await bd.conversation.findUniqueOrThrow({
          where: { id },
          select: { resumen: true },
        });
        expect(conv.resumen).toBeNull();
      },
      opciones,
    );
  });

  it('con la IA detenida por el tope no toma nada; sin configuración tampoco', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { bd, app } = contexto;
        await configurar(contexto);
        guion = () => ({ texto: calificacion() });
        const id = await conversacion(bd);
        await bd.usageEvent.deleteMany();
        await bd.usageEvent.create({
          data: {
            agente: 'ASESOR',
            proveedor: 'OPENAI',
            modelo: 'gpt-prueba',
            tokensIn: 1,
            tokensOut: 1,
            costoUsd: 3,
          },
        });
        await bd.budgetConfig.deleteMany();
        await bd.budgetConfig.create({
          data: { id: 1, topeMensualUsd: 3, alertasPct: [100], accionAlTope: 'BLOQUEAR' },
        });

        expect(await app.get(EvaluadorService).pasada()).toEqual({
          omitida: 'DETENIDA',
          conversaciones: [],
        });

        await bd.budgetConfig.deleteMany();
        await bd.agentConfig.deleteMany({ where: { agente: 'EVALUADOR' } });
        expect(await app.get(EvaluadorService).pasada()).toEqual({
          omitida: 'SIN_CONFIGURACION',
          conversaciones: [],
        });
        expect(await bd.conversationEval.count({ where: { conversationId: id } })).toBe(0);
        expect(llamadas).toEqual([]);
      },
      { ...opciones, ia: { ...opciones.ia, presupuesto: { vigenciaMs: 0 } } },
    );
  });
});
