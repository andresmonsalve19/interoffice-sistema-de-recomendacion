import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Cada prueba arma libros de Excel en memoria: tarda ~1 s sola, pero bajo la carga de
    // `turbo test` (en paralelo con argon2 de la API) pasa de los 5 s por defecto.
    testTimeout: 20_000,
  },
});
