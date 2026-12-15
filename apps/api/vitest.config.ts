import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Las pruebas de la autenticación calculan varios argon2 (64 MiB cada uno): solas pasan
    // holgadas, pero bajo la carga de la suite completa o de `turbo test` superan los 5 s.
    testTimeout: 20_000,
  },
});
