import { describe, expect, it } from 'vitest';
import { comprobarBaseDeDatos } from './salud.js';

describe('comprobarBaseDeDatos', () => {
  it("devuelve 'error' (sin lanzar) si la base no responde", async () => {
    // Puerto 1 en localhost: conexión rechazada de inmediato.
    await expect(comprobarBaseDeDatos('postgres://u:p@127.0.0.1:1/x', 500)).resolves.toBe('error');
  });

  it("devuelve 'error' con una URL inválida", async () => {
    await expect(comprobarBaseDeDatos('no-es-una-url', 500)).resolves.toBe('error');
  });
});
