import {
  type FabricaDeModelos,
  MODELO_EMBEDDINGS,
  NOMBRE_MODELO_EMBEDDINGS,
} from '@interoffice/ai';
import { Prisma } from '@interoffice/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
  clientePruebas,
  conApp,
  conBd,
  type ContextoE2e,
  cuerpo,
  TOPE_E2E,
} from '../pruebas/app-bd.prueba.js';
import { ENTORNO_PRUEBA } from '../entorno.prueba.js';
import {
  costoDeLlamada,
  type FabricaEmbeddings,
  GatewayIaService,
  type ResultadoPrueba,
  VIGENCIA_FALLA_MODELOS_MS,
  VIGENCIA_LISTA_MODELOS_MS,
} from './gateway.service.js';
import { ESPERA_PRUEBA_MS, PRUEBAS_POR_HORA } from './ia.controller.js';

/**
 * El gateway de IA contra la BD (tarea 5.1): modelos simulados, sin red. Claves de mentira.
 * Cambiar el proveedor en el panel cambia el modelo de la siguiente llamada, sin desplegar.
 */
describe.skipIf(!conBd)('IA: gateway contra la BD', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Modelos que fallan (`falla`) o responden con 10 tokens de entrada y 5 de salida. */
  const falla = new Set<string>();
  /** Modelos que tardan en responder (para las pruebas simultáneas). */
  const lento = new Set<string>();
  const usadas: string[] = [];
  const fabrica: FabricaDeModelos = (proveedor, modelo, clave) => {
    usadas.push(`${proveedor}:${modelo}:${clave.slice(-4)}`);
    return {
      specificationVersion: 'v4',
      provider: proveedor.toLowerCase(),
      modelId: modelo,
      supportedUrls: {},
      doGenerate: async () => {
        if (lento.has(modelo)) await new Promise((resolver) => setTimeout(resolver, 100));
        if (falla.has(modelo)) throw new Error('caído');
        return {
          content: [{ type: 'text', text: 'listo' }],
          finishReason: { unified: 'stop', raw: undefined },
          usage: {
            inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
            outputTokens: { total: 5, text: 5, reasoning: undefined },
          },
          warnings: [],
        };
      },
      doStream: () => Promise.reject(new Error('sin flujo en estas pruebas')),
    };
  };
  /** La lista de modelos que daría OpenAI (sin red), o un error del proveedor (`falloModelos`). */
  let falloModelos: number | null = null;
  const fetchModelos = vi.fn<typeof globalThis.fetch>(() =>
    Promise.resolve(
      falloModelos !== null
        ? new Response('{}', { status: falloModelos })
        : Response.json({
            data: [
              { id: 'gpt-prueba-b' },
              { id: 'text-embedding-3-small' },
              { id: 'gpt-prueba-a' },
            ],
          }),
    ),
  );
  const opciones = { ia: { fabrica, esperaBaseMs: 1, fetchModelos } };

  const CLAVE_OPENAI = `sk-prueba-${'o'.repeat(30)}OP01`;
  const CLAVE_GOOGLE = `sk-prueba-${'g'.repeat(30)}GO02`;

  async function preparar({ enviar, reautenticar, bd }: ContextoE2e) {
    falla.clear();
    lento.clear();
    usadas.length = 0;
    await reautenticar();
    // La BD de desarrollo puede tener al guardián configurado; la transacción lo devuelve.
    await bd.agentConfig.deleteMany({ where: { agente: 'GUARDIAN' } });
    await bd.modelPricing.create({
      data: {
        proveedor: 'OPENAI',
        modelo: 'gpt-prueba-gateway',
        usdPorMTokIn: new Prisma.Decimal('0.25'),
        usdPorMTokOut: new Prisma.Decimal('2'),
        vigenteDesde: new Date('2026-01-01T00:00:00Z'),
      },
    });
    // Un precio futuro no aplica todavía.
    await bd.modelPricing.create({
      data: {
        proveedor: 'OPENAI',
        modelo: 'gpt-prueba-gateway',
        usdPorMTokIn: new Prisma.Decimal('99'),
        usdPorMTokOut: new Prisma.Decimal('99'),
        vigenteDesde: new Date('2099-01-01T00:00:00Z'),
      },
    });
    for (const [proveedor, clave] of [
      ['OPENAI', CLAVE_OPENAI],
      ['GOOGLE', CLAVE_GOOGLE],
    ] as const) {
      const respuesta = await enviar('POST', '/admin-api/ia/claves', { proveedor, clave });
      expect(respuesta.statusCode).toBe(201);
    }
    const configurar = (cuerpoAgente: object) =>
      enviar('PUT', '/admin-api/ia/agentes/GUARDIAN', {
        temperatura: 0.2,
        maxTokens: 400,
        ...cuerpoAgente,
      });
    return { configurar };
  }

  /** Las pruebas seguidas del mismo agente esperan `ESPERA_PRUEBA_MS`: aquí se adelanta el reloj. */
  function esperarPrueba() {
    vi.setSystemTime(Date.now() + ESPERA_PRUEBA_MS + 1);
  }

  async function probar(enviar: ContextoE2e['enviar']) {
    const respuesta = await enviar('POST', '/admin-api/ia/agentes/GUARDIAN/probar');
    expect(respuesta.statusCode).toBe(200);
    return cuerpo<ResultadoPrueba>(respuesta);
  }

  it('prueba el agente, registra el uso con el precio vigente y cambia de proveedor sin desplegar', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { enviar, bd } = contexto;
        const { configurar } = await preparar(contexto);
        expect(await probar(enviar)).toMatchObject({ ok: false, codigo: 'SIN_CONFIGURACION' });
        esperarPrueba();

        await configurar({ proveedor: 'OPENAI', modelo: 'gpt-prueba-gateway', respaldo: null });
        expect(await probar(enviar)).toMatchObject({
          ok: true,
          respondio: { proveedor: 'OPENAI', modelo: 'gpt-prueba-gateway', respaldo: false },
          tokensEntrada: 10,
          tokensSalida: 5,
          sinPrecio: false,
        });
        expect(usadas).toEqual(['OPENAI:gpt-prueba-gateway:OP01']);
        const uso = await bd.usageEvent.findFirstOrThrow({
          where: { agente: 'GUARDIAN' },
          orderBy: { createdAt: 'desc' },
        });
        // 10 × 0,25 + 5 × 2 = 12,5 USD por millón: 0,0000125 → 0,000013 con 6 decimales.
        expect(uso).toMatchObject({ proveedor: 'OPENAI', tokensIn: 10, tokensOut: 5 });
        expect(uso.costoUsd.toString()).toBe('0.000013');
        expect(uso.conversationId).toBeNull();

        // Otro proveedor desde el panel: la siguiente llamada ya lo usa, sin reiniciar la app.
        esperarPrueba();
        await configurar({ proveedor: 'GOOGLE', modelo: 'gemini-prueba', respaldo: null });
        usadas.length = 0;
        expect(await probar(enviar)).toMatchObject({
          ok: true,
          respondio: { proveedor: 'GOOGLE', modelo: 'gemini-prueba', respaldo: false },
        });
        expect(usadas).toEqual(['GOOGLE:gemini-prueba:GO02']);
      },
      opciones,
    );
  });

  it('un prompt sustituto solo vale dentro de su contexto, también en sus promesas', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { app } = contexto;
        const { configurar } = await preparar(contexto);
        await configurar({ proveedor: 'OPENAI', modelo: 'gpt-prueba-gateway', respaldo: null });
        const servicio = app.get(GatewayIaService);
        const prompt = () => servicio.configuracion('GUARDIAN').then((c) => c?.prompt ?? null);
        const antes = await prompt();
        const sustituto = { id: '00000000-0000-7000-8000-000000000001', contenido: 'Candidato' };
        const dentro = await servicio.conPromptsSustitutos(
          new Map([['GUARDIAN', sustituto]]),
          async () => {
            await new Promise((resolver) => setTimeout(resolver, 5));
            // Otro agente no cambia.
            const asesor = await servicio.configuracion('ASESOR');
            return { guardian: await prompt(), asesor: asesor?.prompt?.id ?? null };
          },
        );
        expect(dentro.guardian).toEqual(sustituto);
        expect(dentro.asesor).not.toBe(sustituto.id);
        // Afuera, y a la vez que otro contexto, sigue el activo.
        const [fuera, paralelo] = await Promise.all([
          prompt(),
          servicio.conPromptsSustitutos(new Map([['GUARDIAN', sustituto]]), prompt),
        ]);
        expect(fuera).toEqual(antes);
        expect(paralelo).toEqual(sustituto);
      },
      opciones,
    );
  });

  it('pasa al respaldo si el principal falla, y sin precio el costo queda en 0', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { enviar, bd } = contexto;
        const { configurar } = await preparar(contexto);
        await configurar({
          proveedor: 'OPENAI',
          modelo: 'gpt-caido',
          respaldo: { proveedor: 'GOOGLE', modelo: 'gemini-respaldo' },
        });
        falla.add('gpt-caido');
        const resultado = await probar(enviar);
        expect(resultado).toMatchObject({
          ok: true,
          respondio: { proveedor: 'GOOGLE', modelo: 'gemini-respaldo', respaldo: true },
          sinPrecio: true,
        });
        expect(usadas).toEqual(['OPENAI:gpt-caido:OP01', 'GOOGLE:gemini-respaldo:GO02']);
        const usos = await bd.usageEvent.findMany({ where: { agente: 'GUARDIAN' } });
        expect(usos).toHaveLength(1);
        expect(usos[0]).toMatchObject({ proveedor: 'GOOGLE', modelo: 'gemini-respaldo' });
        expect(usos[0]?.costoUsd.toString()).toBe('0');

        const auditoria = await bd.auditLog.findFirstOrThrow({
          where: { accion: 'agente_ia.probado' },
        });
        const agente = await bd.agentConfig.findUniqueOrThrow({ where: { agente: 'GUARDIAN' } });
        expect(auditoria.entidadId).toBe(agente.id);
        expect(auditoria.despues).toEqual({
          agente: 'GUARDIAN',
          proveedor: 'GOOGLE',
          modelo: 'gemini-respaldo',
          resultado: 'respaldo',
        });
      },
      opciones,
    );
  });

  it('si no se puede leer el precio, la prueba que respondió sale bien y avisa sin precio', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { app, enviar } = contexto;
        const { configurar } = await preparar(contexto);
        await configurar({ proveedor: 'OPENAI', modelo: 'gpt-prueba-gateway', respaldo: null });
        // `precioVigente` es privado: se reemplaza para simular que la consulta falla.
        const servicio = app.get<GatewayIaService, { precioVigente: () => Promise<unknown> }>(
          GatewayIaService,
        );
        vi.spyOn(servicio, 'precioVigente').mockRejectedValue(new Error('bd caída'));
        expect(await probar(enviar)).toMatchObject({ ok: true, sinPrecio: true });
      },
      opciones,
    );
  });

  /** El gasto del mes de la BD de desarrollo se borra (la transacción lo devuelve) y se fija. */
  async function gastoDelMes(bd: ContextoE2e['bd'], costoUsd: string) {
    await bd.usageEvent.deleteMany();
    await bd.usageEvent.create({
      data: {
        agente: 'ASESOR',
        proveedor: 'OPENAI',
        modelo: 'gpt-prueba-gateway',
        tokensIn: 1,
        tokensOut: 1,
        costoUsd: new Prisma.Decimal(costoUsd),
      },
    });
  }

  const conTopeAlDia = { ia: { ...opciones.ia, presupuesto: { vigenciaMs: 0 } } };

  it('al tope detiene la IA o la pasa al modelo económico; la prueba del panel sigue', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { app, enviar, bd } = contexto;
        const { configurar } = await preparar(contexto);
        await configurar({
          proveedor: 'OPENAI',
          modelo: 'gpt-prueba-gateway',
          respaldo: { proveedor: 'GOOGLE', modelo: 'gemini-respaldo' },
        });
        const servicio = app.get(GatewayIaService);
        const principal = () =>
          servicio.configuracionConTope('GUARDIAN', 'AGENTE').then((c) => c?.principal);
        const DEL_PANEL = { proveedor: 'OPENAI', modelo: 'gpt-prueba-gateway' };

        // Sin presupuesto, la configuración del panel aunque haya gasto.
        await bd.budgetConfig.deleteMany();
        await gastoDelMes(bd, '4.99');
        expect(await principal()).toEqual(DEL_PANEL);

        await bd.budgetConfig.create({
          data: {
            id: 1,
            topeMensualUsd: new Prisma.Decimal('5'),
            alertasPct: [50, 80, 100],
            accionAlTope: 'BLOQUEAR',
          },
        });
        expect(await principal()).toEqual(DEL_PANEL);

        // Justo en el tope: detenida.
        await gastoDelMes(bd, '5');
        await expect(principal()).rejects.toMatchObject({ codigo: 'PRESUPUESTO' });
        // La prueba del panel no se detiene: sirve para revisar los modelos.
        expect(await probar(enviar)).toMatchObject({ ok: true });

        // DEGRADAR sin modelo económico también la detiene (falla cerrado).
        await bd.budgetConfig.update({ where: { id: 1 }, data: { accionAlTope: 'DEGRADAR' } });
        await expect(principal()).rejects.toMatchObject({ codigo: 'PRESUPUESTO' });

        // Con modelo económico: ese modelo, sin respaldo, y el mismo prompt y ajustes.
        await bd.budgetConfig.update({
          where: { id: 1 },
          data: { proveedorEconomico: 'GOOGLE', modeloEconomico: 'gemini-economico' },
        });
        expect(await servicio.configuracionConTope('GUARDIAN', 'AGENTE')).toMatchObject({
          principal: { proveedor: 'GOOGLE', modelo: 'gemini-economico' },
          respaldo: null,
          maxTokens: 400,
        });
        // Un tope nuevo en el panel aplica en la siguiente llamada.
        await bd.budgetConfig.update({
          where: { id: 1 },
          data: { topeMensualUsd: new Prisma.Decimal('20') },
        });
        expect(await principal()).toEqual(DEL_PANEL);
      },
      conTopeAlDia,
    );
  });

  it('el panel prueba el modelo económico sin respaldo, y sin uno guardado lo dice', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { enviar, bd } = contexto;
        const { configurar } = await preparar(contexto);
        await configurar({
          proveedor: 'OPENAI',
          modelo: 'gpt-prueba-gateway',
          respaldo: { proveedor: 'GOOGLE', modelo: 'gemini-respaldo' },
        });
        const URL = '/admin-api/ia/agentes/GUARDIAN/probar?modelo=economico';
        await bd.budgetConfig.deleteMany();
        const sinEconomico = await enviar('POST', URL);
        expect(sinEconomico.statusCode).toBe(200);
        expect(cuerpo<ResultadoPrueba>(sinEconomico)).toMatchObject({
          ok: false,
          codigo: 'SIN_CONFIGURACION',
        });
        expect(usadas).toEqual([]);
        esperarPrueba();

        await bd.budgetConfig.create({
          data: {
            id: 1,
            topeMensualUsd: new Prisma.Decimal('5'),
            alertasPct: [100],
            accionAlTope: 'DEGRADAR',
            proveedorEconomico: 'OPENAI',
            modeloEconomico: 'gpt-economico',
          },
        });
        // Si el económico falla, no pasa al respaldo del agente: se prueba ese modelo solo.
        falla.add('gpt-economico');
        const fallida = await enviar('POST', URL);
        expect(cuerpo<ResultadoPrueba>(fallida)).toMatchObject({ ok: false });
        expect(usadas).toEqual(['OPENAI:gpt-economico:OP01']);
        esperarPrueba();

        falla.clear();
        const buena = await enviar('POST', URL);
        expect(cuerpo<ResultadoPrueba>(buena)).toMatchObject({
          ok: true,
          respondio: { proveedor: 'OPENAI', modelo: 'gpt-economico', respaldo: false },
        });
        const auditoria = await bd.auditLog.findFirstOrThrow({
          where: { accion: 'agente_ia.probado' },
          orderBy: { createdAt: 'desc' },
        });
        expect(auditoria.despues).toMatchObject({ economico: true });

        // Otro valor de `modelo` no se acepta.
        esperarPrueba();
        const rara = await enviar('POST', '/admin-api/ia/agentes/GUARDIAN/probar?modelo=otro');
        expect(rara.statusCode).toBe(400);
      },
      opciones,
    );
  });

  it('con DEGRADAR, sobre el techo de 2 veces el tope la IA se detiene', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { app, bd } = contexto;
        const { configurar } = await preparar(contexto);
        await configurar({ proveedor: 'OPENAI', modelo: 'gpt-prueba-gateway', respaldo: null });
        const servicio = app.get(GatewayIaService);
        await bd.budgetConfig.deleteMany();
        await bd.budgetConfig.create({
          data: {
            id: 1,
            topeMensualUsd: new Prisma.Decimal('5'),
            alertasPct: [100],
            accionAlTope: 'DEGRADAR',
            proveedorEconomico: 'GOOGLE',
            modeloEconomico: 'gemini-economico',
          },
        });
        await gastoDelMes(bd, '9.99');
        expect(await servicio.detenida()).toBe(false);
        expect(
          (await servicio.configuracionConTope('GUARDIAN', 'AGENTE'))?.principal,
        ).toMatchObject({ modelo: 'gemini-economico' });
        await gastoDelMes(bd, '10');
        expect(await servicio.detenida()).toBe(true);
        await expect(servicio.configuracionConTope('GUARDIAN', 'AGENTE')).rejects.toMatchObject({
          codigo: 'PRESUPUESTO',
        });
      },
      conTopeAlDia,
    );
  });

  it('registra el embedding aunque falle después de medir', async () => {
    const fabricaEmbeddings: FabricaEmbeddings = (_clave, alMedir) => ({
      modelo: NOMBRE_MODELO_EMBEDDINGS,
      dimensiones: MODELO_EMBEDDINGS.dimensiones,
      generar: () => {
        alMedir(1_000);
        return Promise.reject(new Error('vector inválido'));
      },
    });
    await conApp(
      prisma,
      async (contexto) => {
        const { app, bd } = contexto;
        await preparar(contexto);
        await bd.budgetConfig.deleteMany();
        await bd.usageEvent.deleteMany({ where: { modelo: MODELO_EMBEDDINGS.id } });
        await expect(
          app
            .get(GatewayIaService)
            .embeddingDeConsulta('silla', { agente: 'ASESOR', conversacionId: null }),
        ).rejects.toThrow('vector inválido');
        expect(
          await bd.usageEvent.findFirstOrThrow({ where: { modelo: MODELO_EMBEDDINGS.id } }),
        ).toMatchObject({ agente: 'ASESOR', tokensIn: 1_000 });
      },
      { ia: { ...conTopeAlDia.ia, fabricaEmbeddings } },
    );
  });

  it('registra el embedding de una búsqueda a nombre del asesor y no lo pide con la IA detenida', async () => {
    const pedidos: string[][] = [];
    const fabricaEmbeddings: FabricaEmbeddings = (_clave, alMedir) => ({
      modelo: NOMBRE_MODELO_EMBEDDINGS,
      dimensiones: MODELO_EMBEDDINGS.dimensiones,
      generar: (textos) => {
        pedidos.push([...textos]);
        alMedir(50_000);
        return Promise.resolve(
          textos.map(() => Array<number>(MODELO_EMBEDDINGS.dimensiones).fill(0.1)),
        );
      },
    });
    await conApp(
      prisma,
      async (contexto) => {
        const { app, bd } = contexto;
        await preparar(contexto);
        await bd.modelPricing.create({
          data: {
            proveedor: 'OPENAI',
            modelo: MODELO_EMBEDDINGS.id,
            usdPorMTokIn: new Prisma.Decimal('0.02'),
            usdPorMTokOut: new Prisma.Decimal('0'),
            vigenteDesde: new Date('2026-01-01T00:00:00Z'),
          },
        });
        await bd.budgetConfig.deleteMany();
        await gastoDelMes(bd, '1');
        const servicio = app.get(GatewayIaService);
        const conversacion = await bd.conversation.create({ data: { priceListNumero: 1 } });

        const embedding = await servicio.embeddingDeConsulta('silla ergonómica', {
          agente: 'ASESOR',
          conversacionId: conversacion.id,
        });
        expect(embedding?.modelo).toBe(NOMBRE_MODELO_EMBEDDINGS);
        const uso = await bd.usageEvent.findFirstOrThrow({
          where: { modelo: MODELO_EMBEDDINGS.id },
        });
        // 50 000 × 0,02 USD por millón = 0,001 USD.
        expect(uso).toMatchObject({
          agente: 'ASESOR',
          proveedor: 'OPENAI',
          tokensIn: 50_000,
          tokensOut: 0,
          conversationId: conversacion.id,
        });
        expect(uso.costoUsd.toString()).toBe('0.001');

        // Con la IA detenida, la búsqueda sigue por palabras: no se pide ni se cobra.
        await bd.budgetConfig.create({
          data: {
            id: 1,
            topeMensualUsd: new Prisma.Decimal('1'),
            alertasPct: [100],
            accionAlTope: 'BLOQUEAR',
          },
        });
        expect(
          await servicio.embeddingDeConsulta('silla', { agente: 'ASESOR', conversacionId: null }),
        ).toBeNull();
        expect(pedidos).toEqual([['silla ergonómica']]);
      },
      { ia: { ...conTopeAlDia.ia, fabricaEmbeddings } },
    );
  });

  it('si fallan los dos dice por qué sin el mensaje del proveedor, y no deja probar seguido', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { enviar, bd } = contexto;
        const { configurar } = await preparar(contexto);
        await configurar({
          proveedor: 'OPENAI',
          modelo: 'gpt-caido',
          respaldo: { proveedor: 'ANTHROPIC', modelo: 'claude-sin-clave' },
        });
        falla.add('gpt-caido');
        const resultado = await probar(enviar);
        expect(resultado).toMatchObject({
          ok: false,
          codigo: 'PROVEEDOR',
          intentos: [
            { proveedor: 'OPENAI', modelo: 'gpt-caido', motivo: 'otro' },
            { proveedor: 'ANTHROPIC', modelo: 'claude-sin-clave', motivo: 'sin_clave' },
          ],
        });
        expect(JSON.stringify(resultado)).not.toContain('caído');
        expect(await bd.usageEvent.count({ where: { agente: 'GUARDIAN' } })).toBe(0);

        const otra = await enviar('POST', '/admin-api/ia/agentes/GUARDIAN/probar');
        expect(otra.statusCode).toBe(429);
        expect(cuerpo(otra)).toMatchObject({ error: 'prueba_reciente' });
        // Otro agente sí se puede probar.
        expect((await enviar('POST', '/admin-api/ia/agentes/ASESOR/probar')).statusCode).toBe(200);
        expect((await enviar('POST', '/admin-api/ia/agentes/VENDEDOR/probar')).statusCode).toBe(
          400,
        );
      },
      opciones,
    );
  });

  it('lista los modelos de conversación con la clave guardada y los guarda 10 minutos', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { enviar, bd } = contexto;
        falloModelos = null;
        fetchModelos.mockClear();
        await preparar(contexto);
        await bd.aIProviderConfig.deleteMany({ where: { proveedor: 'ANTHROPIC' } });
        const listar = async (proveedor: string) => {
          const respuesta = await enviar('GET', `/admin-api/ia/modelos?proveedor=${proveedor}`);
          expect(respuesta.statusCode).toBe(200);
          return cuerpo<{ estado: string; modelos: string[] }>(respuesta);
        };

        expect(await listar('OPENAI')).toEqual({
          estado: 'ok',
          modelos: ['gpt-prueba-a', 'gpt-prueba-b'],
        });
        const [, init] = fetchModelos.mock.calls[0]!;
        expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${CLAVE_OPENAI}`);
        // La segunda vez sale de lo guardado, sin llamar al proveedor.
        await listar('OPENAI');
        expect(fetchModelos).toHaveBeenCalledTimes(1);
        // Sin clave no llama a nadie.
        expect(await listar('ANTHROPIC')).toEqual({ estado: 'sin_clave', modelos: [] });
        expect(fetchModelos).toHaveBeenCalledTimes(1);
        // Si el proveedor falla lo dice, y recuerda la falla solo un minuto.
        falloModelos = 500;
        expect(await listar('GOOGLE')).toEqual({ estado: 'no_disponible', modelos: [] });
        falloModelos = null;
        expect((await listar('GOOGLE')).estado).toBe('no_disponible');
        expect(fetchModelos).toHaveBeenCalledTimes(2);
        vi.setSystemTime(Date.now() + VIGENCIA_FALLA_MODELOS_MS + 1);
        expect((await listar('GOOGLE')).estado).toBe('ok');
        // Una clave que el proveedor rechaza se dice aparte (pasados los 10 minutos de la lista).
        vi.setSystemTime(Date.now() + VIGENCIA_LISTA_MODELOS_MS + 1);
        falloModelos = 401;
        expect(await listar('OPENAI')).toEqual({ estado: 'clave_rechazada', modelos: [] });
        falloModelos = null;
        // Un proveedor que no existe es un error de validación.
        const otro = await enviar('GET', '/admin-api/ia/modelos?proveedor=OTRO');
        expect(otro.statusCode).toBe(400);
      },
      opciones,
    );
  });

  it('pide sesión, el origen del panel y el token CSRF, y no llama a ningún modelo sin ellos', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { app, enviar } = contexto;
        const { configurar } = await preparar(contexto);
        await configurar({ proveedor: 'OPENAI', modelo: 'gpt-prueba-gateway', respaldo: null });
        const url = '/admin-api/ia/agentes/GUARDIAN/probar';
        const sinSesion = await app.inject({
          method: 'POST',
          url,
          headers: { origin: ENTORNO_PRUEBA.ADMIN_ORIGEN },
        });
        expect(sinSesion.statusCode).toBe(401);
        const otroOrigen = await enviar('POST', url, undefined, { origin: 'https://otro.invalid' });
        expect(otroOrigen.statusCode).toBe(403);
        const sinCsrf = await enviar('POST', url, undefined, { 'x-csrf-token': 'otro' });
        expect(sinCsrf.statusCode).toBe(403);
        expect(cuerpo(sinCsrf)).toMatchObject({ error: 'csrf_invalido' });
        expect(usadas).toEqual([]);
        expect(await contexto.bd.auditLog.count({ where: { accion: 'agente_ia.probado' } })).toBe(
          0,
        );
      },
      opciones,
    );
  });

  it('dos pruebas a la vez del mismo agente: una corre y la otra recibe 429', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { enviar } = contexto;
        const { configurar } = await preparar(contexto);
        await configurar({ proveedor: 'OPENAI', modelo: 'gpt-prueba-gateway', respaldo: null });
        lento.add('gpt-prueba-gateway');
        const url = '/admin-api/ia/agentes/GUARDIAN/probar';
        const respuestas = await Promise.all([enviar('POST', url), enviar('POST', url)]);
        expect(respuestas.map((r) => r.statusCode).sort()).toEqual([200, 429]);
        expect(usadas).toHaveLength(1);
      },
      opciones,
    );
  });

  it('tiene un techo de pruebas por hora entre todos los agentes', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { enviar } = contexto;
        await preparar(contexto);
        for (let i = 0; i < PRUEBAS_POR_HORA; i++) {
          await probar(enviar);
          esperarPrueba();
        }
        const pasada = await enviar('POST', '/admin-api/ia/agentes/ASESOR/probar');
        expect(pasada.statusCode).toBe(429);
        expect(cuerpo(pasada)).toMatchObject({ error: 'demasiadas_pruebas' });
        // (Pasada la hora se libera; la sesión del admin vence antes, así que aquí no se mira.)
      },
      opciones,
    );
  });

  it('una falla interna también queda en la auditoría y libera al agente tras la espera', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        const { app, enviar, bd } = contexto;
        await preparar(contexto);
        const servicio = app.get(GatewayIaService);
        vi.spyOn(servicio, 'configuracion').mockRejectedValueOnce(new Error('bd caída'));
        const respuesta = await enviar('POST', '/admin-api/ia/agentes/GUARDIAN/probar');
        expect(respuesta.statusCode).toBe(500);
        expect(respuesta.body).not.toContain('bd caída');
        const auditoria = await bd.auditLog.findFirstOrThrow({
          where: { accion: 'agente_ia.probado' },
        });
        expect(auditoria.despues).toEqual({ agente: 'GUARDIAN', resultado: 'error_interno' });
        esperarPrueba();
        expect(await probar(enviar)).toMatchObject({ ok: false, codigo: 'SIN_CONFIGURACION' });
      },
      opciones,
    );
  });
});

describe('costoDeLlamada', () => {
  it('multiplica por el precio por millón y redondea a 6 decimales', () => {
    const precio = {
      usdPorMTokIn: new Prisma.Decimal('1.25'),
      usdPorMTokOut: new Prisma.Decimal('10'),
    };
    expect(costoDeLlamada(precio, { entrada: 1_000_000, salida: 0 }).toString()).toBe('1.25');
    expect(costoDeLlamada(precio, { entrada: 1234, salida: 567 }).toString()).toBe('0.007213');
    expect(costoDeLlamada(precio, { entrada: 0, salida: 0 }).toString()).toBe('0');
  });

  it('cobra la caché a su precio y, sin él, al de entrada', () => {
    const base = { usdPorMTokIn: new Prisma.Decimal('2'), usdPorMTokOut: new Prisma.Decimal('8') };
    const tokens = {
      entrada: 1_000_000,
      salida: 0,
      cacheLectura: 600_000,
      cacheEscritura: 100_000,
    };
    // Sin precio de caché: todo al de entrada, como si no hubiera caché.
    expect(costoDeLlamada(base, tokens).toString()).toBe('2');
    const conCache = {
      ...base,
      usdPorMTokCacheLectura: new Prisma.Decimal('0.5'),
      usdPorMTokCacheEscritura: new Prisma.Decimal('2.5'),
    };
    // 300 000 × 2 + 600 000 × 0,5 + 100 000 × 2,5 = 1 150 000 → 1,15 USD.
    expect(costoDeLlamada(conCache, tokens).toString()).toBe('1.15');
    // Solo el de lectura registrado: la escritura va al de entrada.
    expect(
      costoDeLlamada(
        { ...base, usdPorMTokCacheLectura: new Prisma.Decimal('0.5') },
        tokens,
      ).toString(),
    ).toBe('1.1');
  });
});
