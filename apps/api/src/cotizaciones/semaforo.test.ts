import { describe, expect, it } from 'vitest';
import { Semaforo } from './cotizaciones.service.js';

describe('Semaforo', () => {
  it('deja pasar el máximo a la vez, hace esperar hasta el tope y rechaza el resto', async () => {
    const lleno = new Error('lleno');
    const semaforo = new Semaforo(1, 1, () => lleno);
    let soltar = () => {};
    const primera = semaforo.con(
      () =>
        new Promise<string>((listo) => {
          soltar = () => listo('primera');
        }),
    );
    const segunda = semaforo.con(() => Promise.resolve('segunda'));
    // Uno armando y uno esperando: el tercero no se cuelga, recibe el error.
    await expect(semaforo.con(() => Promise.resolve('tercera'))).rejects.toBe(lleno);
    soltar();
    expect(await primera).toBe('primera');
    expect(await segunda).toBe('segunda');
    // Con la cola vacía, vuelve a aceptar.
    expect(await semaforo.con(() => Promise.resolve('cuarta'))).toBe('cuarta');
  });
});
