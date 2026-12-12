import { describe, expect, it } from 'vitest';
import { crearFila } from './colas.js';

describe('crearFila', () => {
  it('corre una tarea a la vez, en orden, aunque una falle', async () => {
    const enFila = crearFila();
    const registro: string[] = [];
    let activas = 0;
    const tarea =
      (nombre: string, ms: number, falla = false) =>
      async () => {
        activas++;
        expect(activas).toBe(1);
        registro.push(`inicia ${nombre}`);
        await new Promise((r) => setTimeout(r, ms));
        registro.push(`termina ${nombre}`);
        activas--;
        if (falla) throw new Error(nombre);
        return nombre;
      };
    const resultados = await Promise.allSettled([
      enFila(tarea('análisis', 20)),
      enFila(tarea('aplicación', 5, true)),
      enFila(tarea('limpieza', 1)),
    ]);
    expect(resultados.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
    expect(registro).toEqual([
      'inicia análisis',
      'termina análisis',
      'inicia aplicación',
      'termina aplicación',
      'inicia limpieza',
      'termina limpieza',
    ]);
  });
});
