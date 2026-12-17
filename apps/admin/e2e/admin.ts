import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { join } from 'node:path';
import type { Page } from '@playwright/test';

/** Contraseña propia del admin de prueba (solo para la base local). */
export const CONTRASENA_E2E = 'pasillo-azul-lampara-ventana-93';

function base32(texto: string): Buffer {
  const alfabeto = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of texto.replace(/=+$/, ''))
    bits += alfabeto.indexOf(c).toString(2).padStart(5, '0');
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

/** Último paso de 30 s cuyo código se usó: la API no acepta dos veces el mismo. */
let pasoUsado = -1;

/** Espera, si hace falta, a que la app muestre un código que no se haya usado. */
export async function esperarCodigoNuevo(): Promise<void> {
  while (Math.floor(Date.now() / 30_000) <= pasoUsado) {
    await new Promise((listo) => setTimeout(listo, 1_000));
  }
}

/** El código TOTP de ahora (RFC 6238: SHA-1, 6 números, 30 s), como lo da la app. */
export function codigoTotp(secreto: string): string {
  pasoUsado = Math.floor(Date.now() / 30_000);
  const paso = Buffer.alloc(8);
  paso.writeUInt32BE(pasoUsado, 4);
  const h = createHmac('sha1', base32(secreto)).update(paso).digest();
  const o = (h[19] ?? 0) & 15;
  const v =
    (((h[o] ?? 0) & 127) << 24) |
    ((h[o + 1] ?? 0) << 16) |
    ((h[o + 2] ?? 0) << 8) |
    (h[o + 3] ?? 0);
  return String(v % 1_000_000).padStart(6, '0');
}

/**
 * Crea un admin nuevo con la consola de la API (`admin crear`) y devuelve su correo y la
 * contraseña temporal que la consola muestra una vez. Necesita `E2E_DATABASE_URL`, con un
 * usuario que pueda crear admins en la base local.
 */
export function crearAdmin(): { correo: string; temporal: string } {
  const url = process.env['E2E_DATABASE_URL'];
  if (!url) throw new Error('Falta E2E_DATABASE_URL (la base local donde crear el admin).');
  const { hostname } = new URL(url);
  if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
    throw new Error('E2E_DATABASE_URL debe ser una base de este equipo.');
  }
  const correo = `panel.e2e.${Date.now()}@ejemplo.co`;
  const salida = execFileSync(
    'pnpm',
    [
      'exec',
      'tsx',
      'src/auth-admin/cli.ts',
      'crear',
      '--correo',
      correo,
      '--nombre',
      'Prueba Panel',
    ],
    {
      cwd: join(import.meta.dirname, '../../api'),
      env: { ...process.env, DATABASE_URL: url },
      encoding: 'utf8',
      shell: process.platform === 'win32',
    },
  );
  const temporal = salida
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => /^[A-Za-z0-9_-]{20,}$/.test(l));
  if (!temporal) throw new Error('La consola no mostró la contraseña temporal.');
  return { correo, temporal };
}

/**
 * Primer ingreso completo: contraseña temporal y Turnstile de prueba, enrolamiento de la app
 * (lee la clave en pantalla), contraseña propia y códigos de recuperación. Devuelve la clave TOTP.
 */
export async function primerIngreso(pagina: Page): Promise<{ correo: string; secreto: string }> {
  const { correo, temporal } = crearAdmin();
  await pagina.goto('/ingresar');
  await pagina.getByLabel('Correo').fill(correo);
  await pagina.getByLabel('Contraseña', { exact: true }).fill(temporal);
  await pagina.getByText('Verificación lista.').waitFor();
  await pagina.getByRole('button', { name: 'Continuar' }).click();
  const clave = pagina.locator('p.font-mono').first();
  await clave.waitFor();
  const secreto = ((await clave.textContent()) ?? '').replace(/\s/g, '');
  await pagina.getByLabel('Contraseña nueva', { exact: true }).fill(CONTRASENA_E2E);
  await pagina.getByLabel('Repita la contraseña nueva', { exact: true }).fill(CONTRASENA_E2E);
  // Como lo ofrece el teléfono: el código entero en la primera casilla.
  await pagina.getByLabel('Número 1 de 6').fill(codigoTotp(secreto));
  await pagina.getByRole('button', { name: 'Activar' }).click();
  await pagina.getByLabel('Guardé los códigos en un lugar seguro.').check();
  await pagina.getByRole('button', { name: 'Entrar al panel' }).click();
  await pagina.waitForURL('/');
  return { correo, secreto };
}

/**
 * Crea una cotización ficticia de un cliente de prueba en la base local de las e2e y devuelve su
 * id (`api/src/pruebas/cotizacion-e2e.prueba.ts`). Así la prueba no toca cotizaciones reales.
 */
export function crearCotizacionDePrueba(): string {
  const url = process.env['E2E_DATABASE_URL'];
  if (!url) throw new Error('Falta E2E_DATABASE_URL (la base local donde crear la cotización).');
  const salida = execFileSync('pnpm', ['exec', 'tsx', 'src/pruebas/cotizacion-e2e.prueba.ts'], {
    cwd: join(import.meta.dirname, '../../api'),
    env: { ...process.env, DATABASE_URL: url },
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  const id = salida
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => /^[0-9a-f-]{36}$/.test(l));
  if (!id) throw new Error('No se creó la cotización de prueba.');
  return id;
}
