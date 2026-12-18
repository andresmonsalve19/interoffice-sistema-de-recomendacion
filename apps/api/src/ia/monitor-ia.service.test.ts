import { afterEach, describe, expect, it, vi } from 'vitest';
import { ENTORNO_PRUEBA } from '../entorno.prueba.js';
import type { GatewayIaService, ListaModelos } from './gateway.service.js';
import { CADA_MS, MonitorIaService } from './monitor-ia.service.js';

type Config = Awaited<ReturnType<GatewayIaService['configuracion']>>;

const CONFIG: NonNullable<Config> = {
  principal: { proveedor: 'OPENAI', modelo: 'gpt-5.4-mini' },
  respaldo: { proveedor: 'ANTHROPIC', modelo: 'claude-haiku-4-5' },
  temperatura: 0.3,
  maxTokens: 800,
  prompt: { id: 'p1', contenido: 'Eres Offi.' },
};

const ok: ListaModelos = { estado: 'ok', modelos: ['gpt-5.4-mini'] };

function gatewayFalso(opciones: {
  config?: Config;
  detenida?: boolean;
  listas?: Partial<Record<'OPENAI' | 'ANTHROPIC' | 'GOOGLE', ListaModelos>>;
}) {
  const modelos = vi.fn((p: 'OPENAI' | 'ANTHROPIC' | 'GOOGLE') =>
    Promise.resolve(opciones.listas?.[p] ?? ok),
  );
  const configuracion = vi.fn(() =>
    Promise.resolve(opciones.config === undefined ? CONFIG : opciones.config),
  );
  const gateway = {
    configuracion,
    detenida: vi.fn(() => Promise.resolve(opciones.detenida ?? false)),
    modelos,
  };
  return { gateway: gateway as unknown as GatewayIaService, modelos, configuracion };
}

function monitor(gateway: GatewayIaService, avisar = vi.fn().mockResolvedValue(true)) {
  return {
    servicio: new MonitorIaService(
      gateway,
      { ...ENTORNO_PRUEBA, KUMA_PUSH_IA: 'Ficha_1234' },
      avisar,
    ),
    avisar,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('MonitorIaService.revisar', () => {
  it('up si el proveedor del asesor acepta la clave (con la lista de modelos, que no cobra)', async () => {
    const { gateway, modelos } = gatewayFalso({});
    expect(await monitor(gateway).servicio.revisar()).toEqual({
      estado: 'up',
      mensaje: 'OpenAI acepta la clave.',
    });
    expect(modelos).toHaveBeenCalledTimes(1);
  });

  it('down sin modelo, sin prompt activo o con la IA detenida por el tope', async () => {
    expect(await monitor(gatewayFalso({ config: null }).gateway).servicio.revisar()).toEqual({
      estado: 'down',
      mensaje: 'El asesor no tiene un modelo guardado.',
    });
    const sinPrompt = gatewayFalso({ config: { ...CONFIG, prompt: null } }).gateway;
    expect((await monitor(sinPrompt).servicio.revisar()).mensaje).toBe(
      'El asesor no tiene un prompt activo.',
    );
    const detenida = gatewayFalso({ detenida: true });
    expect(await monitor(detenida.gateway).servicio.revisar()).toEqual({
      estado: 'down',
      mensaje: 'La IA está detenida: se alcanzó el tope de gasto del mes.',
    });
    // Detenida no llega a llamar al proveedor.
    expect(detenida.modelos).not.toHaveBeenCalled();
  });

  it('con el principal caído, sigue arriba si el respaldo de otro proveedor responde', async () => {
    const { gateway } = gatewayFalso({
      listas: { OPENAI: { estado: 'no_disponible', modelos: [] } },
    });
    expect(await monitor(gateway).servicio.revisar()).toEqual({
      estado: 'up',
      mensaje: 'OpenAI no responde. Responde el respaldo (Anthropic).',
    });
  });

  it('down con el motivo si ninguno responde, o si no hay respaldo', async () => {
    const ambos = gatewayFalso({
      listas: {
        OPENAI: { estado: 'clave_rechazada', modelos: [] },
        ANTHROPIC: { estado: 'sin_clave', modelos: [] },
      },
    });
    expect(await monitor(ambos.gateway).servicio.revisar()).toEqual({
      estado: 'down',
      mensaje: 'OpenAI rechazó la clave.',
    });
    const sinRespaldo = gatewayFalso({
      config: { ...CONFIG, respaldo: null },
      listas: { OPENAI: { estado: 'sin_clave', modelos: [] } },
    });
    expect((await monitor(sinRespaldo.gateway).servicio.revisar()).mensaje).toBe(
      'No hay una clave activa de OpenAI.',
    );
    expect(sinRespaldo.modelos).toHaveBeenCalledTimes(1);
  });
});

describe('MonitorIaService: avisos', () => {
  it('sin KUMA_PUSH_IA no revisa ni avisa', async () => {
    const { gateway, configuracion } = gatewayFalso({});
    const servicio = new MonitorIaService(gateway, { ...ENTORNO_PRUEBA }, undefined);
    servicio.onApplicationBootstrap();
    await servicio.revisarYAvisar();
    expect(configuracion).not.toHaveBeenCalled();
    servicio.onModuleDestroy();
  });

  it('al arrancar y cada 5 minutos le dice a Kuma; un error es down con su tipo', async () => {
    vi.useFakeTimers();
    const { gateway, configuracion } = gatewayFalso({});
    const { servicio, avisar } = monitor(gateway);
    servicio.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(0);
    expect(avisar).toHaveBeenLastCalledWith('up', 'OpenAI acepta la clave.');
    configuracion.mockRejectedValueOnce(
      Object.assign(new Error('postgresql://u:p@x/db'), {
        name: 'PrismaClientInitializationError',
      }),
    );
    await vi.advanceTimersByTimeAsync(CADA_MS);
    expect(avisar).toHaveBeenLastCalledWith(
      'down',
      'No se pudo revisar (PrismaClientInitializationError).',
    );
    expect(avisar).toHaveBeenCalledTimes(2);
    servicio.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(CADA_MS);
    expect(avisar).toHaveBeenCalledTimes(2);
  });
});
