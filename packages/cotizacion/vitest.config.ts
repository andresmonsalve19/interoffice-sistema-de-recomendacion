import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Armar y leer cada PDF tarda menos de un segundo solo, pero bajo la carga de `turbo test`
    // pasa de los 5 s por defecto.
    testTimeout: 20_000,
  },
});
