import type { FabricaDeModelos } from '@interoffice/ai';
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
import { costoDeLlamada, type ResultadoPrueba } from './gateway.service.js';
import { ESPERA_PRUEBA_MS } from './ia.controller.js';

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
  const usadas: string[] = [];
  const fabrica: FabricaDeModelos = (proveedor, modelo, clave) => {
    usadas.push(`${proveedor}:${modelo}:${clave.slice(-4)}`);
    return {
      specificationVersion: 'v4',
      provider: proveedor.toLowerCase(),
      modelId: modelo,
      supportedUrls: {},
      doGenerate: () => {
        if (falla.has(modelo)) return Promise.reject(new Error('caído'));
        return Promise.resolve({
          content: [{ type: 'text', text: 'listo' }],
          finishReason: { unified: 'stop', raw: undefined },
          usage: {
            inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
            outputTokens: { total: 5, text: 5, reasoning: undefined },
          },
          warnings: [],
        });
      },
      doStream: () => Promise.reject(new Error('sin flujo en estas pruebas')),
    };
  };
  const opciones = { ia: { fabrica, esperaBaseMs: 1 } };

  const CLAVE_OPENAI = `sk-prueba-${'o'.repeat(30)}OP01`;
  const CLAVE_GOOGLE = `sk-prueba-${'g'.repeat(30)}GO02`;

  async function preparar({ enviar, reautenticar, bd }: ContextoE2e) {
    falla.clear();
    usadas.length = 0;
    await reautenticar();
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
        });
        expect(usadas).toEqual(['OPENAI:gpt-caido:OP01', 'GOOGLE:gemini-respaldo:GO02']);
        const usos = await bd.usageEvent.findMany({ where: { agente: 'GUARDIAN' } });
        expect(usos).toHaveLength(1);
        expect(usos[0]).toMatchObject({ proveedor: 'GOOGLE', modelo: 'gemini-respaldo' });
        expect(usos[0]?.costoUsd.toString()).toBe('0');

        const auditoria = await bd.auditLog.findFirstOrThrow({
          where: { accion: 'agente_ia.probado' },
        });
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
});

describe('costoDeLlamada', () => {
  it('multiplica por el precio por millón y redondea a 6 decimales', () => {
    const precio = {
      usdPorMTokIn: new Prisma.Decimal('1.25'),
      usdPorMTokOut: new Prisma.Decimal('10'),
    };
    expect(costoDeLlamada(precio, 1_000_000, 0).toString()).toBe('1.25');
    expect(costoDeLlamada(precio, 1234, 567).toString()).toBe('0.007213');
    expect(costoDeLlamada(precio, 0, 0).toString()).toBe('0');
  });
});
