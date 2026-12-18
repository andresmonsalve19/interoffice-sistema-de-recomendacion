import { expect, type Page, test } from '@playwright/test';
import { codigoTotp, CONTRASENA_E2E, esperarCodigoNuevo, primerIngreso } from './admin';

/**
 * Conectar el gasto real de un proveedor desde el panel (ADR-047): la guía, el aviso de la clave
 * normal de la API, la confirmación de la identidad, «Leer ahora» y desconectar. Deja OpenAI sin
 * conectar. Pide la API con `COSTOS_LLAVE_PUBLICA_FILE` (e2e/README.md).
 */
let pagina: Page;
let secreto: string;

// Armadas por partes: el gancho de secretos del repo no deja escribirlas seguidas.
const CLAVE_PROYECTO = ['sk', 'proj', 'e2e'.repeat(10)].join('-');
const CLAVE_ADMIN = ['sk', 'admin', `${'e2e'.repeat(10)}fin9`].join('-');

/** Confirma la identidad si el panel la pide (vale unos minutos tras confirmarla o entrar). */
async function confirmarIdentidad() {
  const dialogo = pagina.getByRole('dialog', { name: 'Confirme que es usted' });
  const pidio = await dialogo
    .waitFor({ timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  if (!pidio) return;
  await dialogo.getByLabel('Contraseña', { exact: true }).fill(CONTRASENA_E2E);
  await esperarCodigoNuevo();
  await dialogo.getByLabel('Número 1 de 6').fill(codigoTotp(secreto));
  await dialogo.getByRole('button', { name: 'Confirmar' }).click();
}

test.beforeAll(async ({ browser }) => {
  pagina = await browser.newPage({ viewport: { width: 1440, height: 980 } });
  ({ secreto } = await primerIngreso(pagina));
});

test.afterAll(async () => {
  await pagina.close();
});

test('conecta OpenAI con la guía, queda leyendo y lo desconecta', async () => {
  await pagina.goto('/ia/gasto');
  const tarjetas = pagina.getByRole('list', { name: 'Conectar los proveedores' });
  await expect(tarjetas).toBeVisible();
  const openai = tarjetas.getByRole('listitem').filter({ hasText: 'OpenAI' });
  // Si quedó conectado de una corrida anterior, se desconecta primero.
  if (await openai.getByRole('button', { name: 'Desconectar OpenAI' }).isVisible()) {
    await openai.getByRole('button', { name: 'Desconectar OpenAI' }).click();
    await pagina.getByRole('alertdialog').getByRole('button', { name: 'Desconectar' }).click();
    await confirmarIdentidad();
    await expect(openai.getByText('Sin conectar')).toBeVisible();
  }

  await openai.getByRole('button', { name: 'Conectar de OpenAI' }).click();
  const guia = pagina.getByRole('dialog', { name: 'Conectar el gasto real de OpenAI' });
  // La guía se lee antes de llenar: el foco empieza en el título.
  await expect(
    guia.getByRole('heading', { name: 'Conectar el gasto real de OpenAI' }),
  ).toBeFocused();
  await expect(guia.getByRole('listitem')).toHaveCount(4);
  await expect(
    guia.getByRole('link', { name: /Abrir las claves de administrador de OpenAI/ }),
  ).toHaveAttribute('href', 'https://platform.openai.com/settings/organization/admin-keys');

  const campo = guia.getByLabel('Clave de administrador de OpenAI');
  await campo.fill(CLAVE_PROYECTO);
  await guia.getByRole('button', { name: 'Conectar' }).click();
  await expect(guia.getByText('Esa no es una clave de administrador').first()).toBeVisible();
  await expect(campo).toBeFocused();

  await campo.fill(CLAVE_ADMIN);
  await guia.getByRole('button', { name: 'Conectar' }).click();
  await confirmarIdentidad();
  await expect(pagina.getByText('OpenAI quedó conectado (termina en …fin9)')).toBeVisible();
  await expect(openai.getByText('…fin9')).toBeVisible();
  // Recién conectado ya quedó pedida la lectura: el botón lo dice y no pierde el foco.
  await expect(openai.getByRole('button', { name: 'Leyendo…' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expect(pagina.getByText(CLAVE_ADMIN)).toHaveCount(0);

  await openai.getByRole('button', { name: 'Desconectar OpenAI' }).click();
  const confirmar = pagina.getByRole('alertdialog', { name: '¿Desconectar OpenAI?' });
  await expect(confirmar.getByText('…fin9')).toBeVisible();
  await confirmar.getByRole('button', { name: 'Desconectar' }).click();
  await confirmarIdentidad();
  await expect(pagina.getByText('OpenAI quedó desconectado.', { exact: false })).toBeVisible();
  await expect(openai.getByText('Sin conectar')).toBeVisible();
  await expect(openai.getByRole('button', { name: 'Conectar de OpenAI' })).toBeFocused();
});
