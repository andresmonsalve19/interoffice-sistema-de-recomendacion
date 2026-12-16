import { defineConfig } from '@playwright/test';

const WEB = process.env['E2E_WEB_URL'] ?? 'http://localhost:3000';
const MAILPIT = process.env['E2E_MAILPIT_URL'] ?? 'http://localhost:8025';

/**
 * Solo contra este equipo: las pruebas leen el buzón de Mailpit y crean clientes. Una
 * URL de otro servidor (por ejemplo, la de producción) detiene la corrida antes de empezar.
 */
for (const [variable, valor] of [
  ['E2E_WEB_URL', WEB],
  ['E2E_MAILPIT_URL', MAILPIT],
] as const) {
  const { hostname } = new URL(valor);
  if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
    throw new Error(`${variable} debe apuntar a localhost o 127.0.0.1, no a ${hostname}.`);
  }
}

/**
 * Pruebas de punta a punta de la web del cliente (cómo correrlas: e2e/README.md). Corren contra la web, la API, PostgreSQL y Mailpit ya levantados en este equipo: no van en CI porque
 * necesitan la base con la semilla ficticia. Usan el Chrome instalado (no descargan navegadores).
 */
export default defineConfig({
  testDir: '.',
  testMatch: '*.e2e.ts',
  // Un solo trabajador: comparten los clientes de la semilla y los límites de intentos.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  outputDir: '../node_modules/.e2e-resultados',
  use: {
    baseURL: WEB,
    channel: 'chrome',
    locale: 'es-CO',
    screenshot: 'only-on-failure',
    // Sin trazas: guardarían las cookies de sesión y las contraseñas escritas.
    trace: 'off',
  },
  // Un solo proyecto: la API limita a 10 consultas de documento por IP cada 10 minutos (docs/03 §15).
  // La prueba de lista 1 usa el tamaño de un celular.
  projects: [{ name: 'web', use: { viewport: { width: 1280, height: 800 } } }],
});
