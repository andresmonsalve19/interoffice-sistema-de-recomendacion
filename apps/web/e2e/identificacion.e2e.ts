import { DIGITOS_CODIGO } from '@interoffice/shared';
import { expect, type Page, test } from '@playwright/test';
import { esperarCodigo } from './mailpit';

/**
 * Tarea 6.1: identificación con lista 1, lista 2 (código al correo) y no registrado. Datos
 * ficticios de context/data/clientes-ficticios.csv (`esPrueba`).
 */

/** Espera a que Turnstile (clave de prueba) entregue el token antes de enviar. */
async function esperarVerificacion(pagina: Page) {
  await expect(pagina.getByText('Verificación lista.')).toBeVisible();
}

async function identificar(
  pagina: Page,
  datos: { tipo: 'Persona natural' | 'Empresa'; doc?: string; numero: string; dv?: string },
) {
  await pagina.goto('/');
  await expect(
    pagina.getByRole('heading', { name: 'Identifíquese para ver sus precios' }),
  ).toBeVisible();
  await pagina.getByRole('radio', { name: datos.tipo }).check();
  if (datos.doc) await pagina.getByRole('radio', { name: datos.doc }).check();
  await pagina.getByRole('textbox', { name: /NIT|Número de/ }).fill(datos.numero);
  if (datos.dv !== undefined)
    await pagina.getByRole('textbox', { name: 'DV', exact: true }).fill(datos.dv);
  await esperarVerificacion(pagina);
  await pagina.getByRole('button', { name: 'Continuar' }).click();
}

async function salir(pagina: Page) {
  await pagina.getByRole('button', { name: 'Salir' }).click();
  await expect(pagina).toHaveURL(/\/$/);
  const sesion = await pagina.request.get('/api/cliente/sesion');
  expect(await sesion.json()).toEqual({ estado: 'SIN_SESION' });
}

test.beforeEach(async ({ context }) => {
  await context.clearCookies();
});

test.describe('en un celular', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('lista 1: entra directo con su cédula', async ({ page }) => {
    await identificar(page, { tipo: 'Persona natural', numero: '9990000001' });
    await expect(page).toHaveURL(/\/asesor$/);
    await expect(page.getByRole('heading', { name: 'Offi · su asesor' })).toBeVisible();
    // Offi saluda por el nombre también en la lista 1, sin código (context/12 B55).
    await expect(page.getByText('¡Hola, ANDRÉS MORALES! 👋 Soy Offi')).toBeVisible();
    const sesion = await page.request.get('/api/cliente/sesion');
    expect(await sesion.json()).toMatchObject({ estado: 'ACCESO', nombre: 'ANDRÉS MORALES' });
    await salir(page);
  });
});

test('lista 2: pide el código del correo, rechaza uno equivocado y entra con el bueno', async ({
  page,
}) => {
  // La API envía un código por minuto y 5 por hora a cada cliente, y acepta 15 códigos
  // equivocados en 24 horas (cada corrida gasta 1): ver e2e/README.md.
  const cliente = {
    nit: '999000004',
    dv: '4',
    nombre: 'COMERCIALIZADORA ANDINA',
    correo: 'comercializadora.andina@example.com',
  };
  const desde = new Date();
  await identificar(page, { tipo: 'Empresa', numero: cliente.nit, dv: cliente.dv });

  const titulo = page.getByRole('heading', { name: 'Escriba el código que le enviamos' });
  await expect(titulo).toBeVisible();
  await expect(titulo).toBeFocused();
  await expect(page.getByText(/@example\.com/)).toBeVisible();
  // El nombre no cambia cada segundo: la espera va como descripción.
  await expect(
    page.getByRole('button', { name: 'Pedir otro código', exact: true }),
  ).toHaveAccessibleDescription(/Disponible en \d+ s/);
  const codigo = await esperarCodigo(cliente.correo, desde);

  const campo = page.getByRole('textbox', { name: `Código de ${DIGITOS_CODIGO} dígitos` });
  const equivocado = (codigo === '0'.repeat(DIGITOS_CODIGO) ? '1' : '0').repeat(DIGITOS_CODIGO);
  await campo.fill(equivocado);
  await page.getByRole('button', { name: 'Verificar' }).click();
  await expect(page.getByText(/El código no es correcto/)).toBeVisible();
  await expect(campo).toBeFocused();
  await expect(campo).toHaveAttribute('aria-invalid', 'true');

  // Al recargar con el código pendiente vuelve a la pantalla del código.
  await page.reload();
  await expect(titulo).toBeVisible();

  await campo.fill(codigo);
  await page.getByRole('button', { name: 'Verificar' }).click();
  await expect(page).toHaveURL(/\/asesor$/);
  await expect(page.getByText(`¡Hola, ${cliente.nombre}! 👋 Soy Offi`)).toBeVisible();
  await salir(page);
});

test('no registrado: se registra con autorización de datos y entra con la lista 1', async ({
  page,
}) => {
  // Cédula nueva en cada corrida, con el prefijo 999 de los datos ficticios.
  const numero = `999${String(Date.now()).slice(-7)}`;
  await identificar(page, { tipo: 'Persona natural', numero });

  await expect(page.getByRole('heading', { name: 'Regístrese para continuar' })).toBeVisible();
  await expect(page.getByText('No encontramos ese documento.', { exact: false })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Número de cédula de ciudadanía' })).toHaveValue(
    numero,
  );

  // Sin datos: cada campo dice qué falta y el foco va al primero.
  await esperarVerificacion(page);
  await page.getByRole('button', { name: 'Registrarme' }).click();
  await expect(page.getByRole('textbox', { name: 'Nombre completo' })).toBeFocused();
  await expect(page.getByText('Debe autorizar el tratamiento de sus datos.')).toBeVisible();
  await expect(page.getByText(/Revise los \d campos marcados\./)).toBeVisible();

  await page.getByRole('textbox', { name: 'Nombre completo' }).fill('Prueba E2E Web');
  await page
    .getByRole('textbox', { name: 'Correo electrónico' })
    .fill(`prueba.e2e.${numero}@example.com`);
  await page
    .getByRole('checkbox', { name: 'Acepto la autorización de tratamiento de datos personales' })
    .check();
  await esperarVerificacion(page);
  await page.getByRole('button', { name: 'Registrarme' }).click();

  await expect(page).toHaveURL(/\/asesor$/);
  await expect(page.getByRole('heading', { name: 'Offi · su asesor' })).toBeVisible();
  await salir(page);

  // Ya registrado: la próxima vez entra directo.
  await identificar(page, { tipo: 'Persona natural', numero });
  await expect(page).toHaveURL(/\/asesor$/);
  await salir(page);
});

test('sin sesión, /asesor vuelve al inicio', async ({ page }) => {
  await page.goto('/asesor');
  await expect(page).toHaveURL(/\/$/);
});
