import { defineConfig } from '@playwright/test';

const PANEL = process.env['E2E_PANEL_URL'] ?? 'http://localhost:3002';

/** Solo contra este equipo: las pruebas crean un admin en la base. */
const { hostname } = new URL(PANEL);
if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
  throw new Error(`E2E_PANEL_URL debe apuntar a localhost o 127.0.0.1, no a ${hostname}.`);
}

/**
 * Pruebas de punta a punta del panel (cómo correrlas: e2e/README.md). Corren contra el panel y la
 * API ya levantados en este equipo; no van en CI. Usan el Chrome instalado.
 */
export default defineConfig({
  testDir: '.',
  testMatch: '*.e2e.ts',
  // Un solo trabajador: el ingreso cuenta intentos por IP.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  outputDir: '../node_modules/.e2e-resultados',
  use: {
    baseURL: PANEL,
    channel: 'chrome',
    locale: 'es-CO',
    screenshot: 'only-on-failure',
    // Sin trazas: guardarían la cookie de la sesión y las contraseñas escritas.
    trace: 'off',
  },
  projects: [{ name: 'panel', use: { viewport: { width: 1440, height: 980 } } }],
});
