import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatService } from './chat.service.js';

/** El mapa privado de turnos en curso, para simular un turno sin el modelo ni la BD. */
type ConTurnos = { turnos: Map<string, { mensajeId: string; fin: Promise<unknown> }> };

function servicioCon(sesionId: string, mensajeId: string, fin: Promise<unknown>): ChatService {
  const servicio = new ChatService(
    ...([{}, {}, {}, {}] as unknown as ConstructorParameters<typeof ChatService>),
  );
  (servicio as unknown as ConTurnos).turnos.set(sesionId, { mensajeId, fin });
  return servicio;
}

describe('ChatService.esperarGuardado', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('vuelve enseguida si no hay turno en curso o es de otra respuesta', async () => {
    const servicio = servicioCon('s-1', 'm-1', new Promise(() => undefined));
    await expect(servicio.esperarGuardado('s-2', 'm-1', 5_000)).resolves.toBe(false);
    await expect(servicio.esperarGuardado('s-1', 'm-otro', 5_000)).resolves.toBe(false);
  });

  it('espera el guardado de esa respuesta y vuelve al terminar', async () => {
    let guardar!: () => void;
    const fin = new Promise<void>((resolver) => (guardar = resolver));
    const servicio = servicioCon('s-1', 'm-1', fin);
    let listo = false;
    const espera = servicio.esperarGuardado('s-1', 'm-1', 60_000).then((esperó) => {
      listo = true;
      return esperó;
    });
    await Promise.resolve();
    expect(listo).toBe(false);
    guardar();
    await expect(espera).resolves.toBe(true);
  });

  it('no espera más del plazo si el guardado no termina', async () => {
    vi.useFakeTimers();
    const servicio = servicioCon('s-1', 'm-1', new Promise(() => undefined));
    const espera = servicio.esperarGuardado('s-1', 'm-1', 5_000);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(espera).resolves.toBe(true);
  });
});
