import { expect, type Page, test } from '@playwright/test';
import {
  aceptarAutorizacionSiPide,
  prepararContexto,
  CONTRASENA_E2E,
  crearContrasena,
  entrar,
  escribirContrasena,
  escribirDocumento,
  esperarVerificacion,
  pasoDeContrasena,
} from './entrar';
import { esperarCorreo } from './mailpit';

/**
 * Tarea 6.1 con la contraseña (ADR-036): lista 1, lista 2 y no registrado. Datos ficticios de
 * context/data/clientes-ficticios.csv (`esPrueba`).
 */

const ASUNTO_AVISO = 'Se creó una contraseña para su cuenta en Interoffice';

async function salir(pagina: Page) {
  await pagina.getByRole('button', { name: 'Salir' }).click();
  await expect(pagina).toHaveURL(/\/$/);
  const sesion = await pagina.request.get('/api/cliente/sesion');
  expect(await sesion.json()).toEqual({ estado: 'SIN_SESION' });
}

test.beforeEach(({ context }) => prepararContexto(context));

test.describe('en un celular', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('lista 1: entra con su cédula y su contraseña', async ({ page }) => {
    await entrar(page, { tipo: 'Persona natural', numero: '9990000001' });
    await expect(page.getByRole('heading', { name: /^Offi.*Tu asesor virtual$/ })).toBeVisible();
    await expect(page.getByText('¡Hola, ANDRÉS MORALES! 👋 Soy Offi')).toBeVisible();
    const sesion = await page.request.get('/api/cliente/sesion');
    expect(await sesion.json()).toMatchObject({ estado: 'ACCESO', nombre: 'ANDRÉS MORALES' });
    await salir(page);
  });
});

test('lista 2: la primera vez crea la contraseña; después rechaza una equivocada', async ({
  page,
}) => {
  // La API acepta 10 contraseñas equivocadas por cliente y conexión cada hora y 30 por cliente
  // en 24 horas (cada corrida gasta 1): ver e2e/README.md.
  const cliente = {
    tipo: 'Empresa' as const,
    numero: '999000004',
    dv: '4',
    nombre: 'COMERCIALIZADORA ANDINA',
    correo: 'comercializadora.andina@example.com',
  };
  const desde = new Date();
  await escribirDocumento(page, cliente);

  if ((await pasoDeContrasena(page)) === 'crear') {
    const titulo = page.getByRole('heading', { name: 'Cree su contraseña' });
    await expect(titulo).toBeFocused();
    // El correo va enmascarado: solo lo reconoce su dueño.
    await expect(page.getByText(/c\*\*\*@example\.com/)).toBeVisible();

    // Corta y distinta: cada casilla dice qué falta y el foco va a la primera.
    await page.getByLabel('Contraseña', { exact: true }).fill('corta');
    await page.getByLabel('Repita la contraseña').fill('otra');
    await page.getByRole('button', { name: 'Crear y entrar' }).click();
    await expect(page.getByText('Debe tener al menos 8 caracteres.')).toBeVisible();
    await expect(page.getByText('No coincide con la contraseña.')).toBeVisible();
    await expect(page.getByLabel('Contraseña', { exact: true })).toBeFocused();

    await crearContrasena(page);
    await expect(page).toHaveURL(/\/asesor$/);
    await aceptarAutorizacionSiPide(page);
    const aviso = await esperarCorreo(cliente.correo, ASUNTO_AVISO, desde);
    expect(aviso.texto).not.toContain(CONTRASENA_E2E);
    await salir(page);
    await escribirDocumento(page, cliente);
  }

  const titulo = page.getByRole('heading', { name: 'Escriba su contraseña' });
  await expect(titulo).toBeVisible();
  await expect(titulo).toBeFocused();
  await expect(page.getByRole('button', { name: '¿Olvidó su contraseña?' })).toBeVisible();

  const campo = page.getByLabel('Contraseña', { exact: true });
  await escribirContrasena(page, 'no-es-la-contrasena');
  await expect(page.getByText('El documento o la contraseña no son correctos.')).toBeVisible();
  await expect(campo).toBeFocused();
  await expect(campo).toHaveAttribute('aria-invalid', 'true');
  await expect(campo).toHaveValue('');

  await escribirContrasena(page);
  await expect(page).toHaveURL(/\/asesor$/);
  await aceptarAutorizacionSiPide(page);
  await expect(page.getByText(`¡Hola, ${cliente.nombre}! 👋 Soy Offi`)).toBeVisible();
  await salir(page);
});

test('no registrado: se registra con contraseña y autorización de datos, y vuelve a entrar', async ({
  page,
}) => {
  // Cédula nueva en cada corrida, con el prefijo 999 de los datos ficticios.
  const numero = `999${String(Date.now()).slice(-7)}`;
  await escribirDocumento(page, { tipo: 'Persona natural', numero });

  await expect(page.getByRole('heading', { name: 'Regístrese para continuar' })).toBeVisible();
  await expect(page.getByText(`No encontramos el documento ${numero}.`)).toBeVisible();

  // Sin datos: cada campo dice qué falta y el foco va al primero.
  await esperarVerificacion(page);
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.getByRole('textbox', { name: 'Nombre completo' })).toBeFocused();
  await expect(page.getByText('Escriba una contraseña.')).toBeVisible();
  await expect(page.getByText('Debe autorizar el tratamiento de sus datos.')).toBeVisible();
  await expect(page.getByText(/Revise los \d campos marcados\./)).toBeVisible();

  await page.getByRole('textbox', { name: 'Nombre completo' }).fill('Prueba E2E Web');
  await page
    .getByRole('textbox', { name: 'Correo electrónico' })
    .fill(`prueba.e2e.${numero}@example.com`);
  await page.getByLabel('Contraseña', { exact: true }).fill(CONTRASENA_E2E);
  await page.getByLabel('Repita la contraseña').fill(CONTRASENA_E2E);
  await page
    .getByRole('checkbox', { name: 'Acepto la autorización de tratamiento de datos personales' })
    .check();
  // El texto completo se despliega y enlaza la política; el seguimiento es aparte y opcional.
  await page.getByText('Leer la autorización completa').click();
  await expect(page.getByText(/NIT 901\.735\.027-1/)).toBeVisible();
  await expect(page.getByRole('link', { name: /Política de tratamiento de datos/ })).toBeVisible();
  const seguimiento = page.getByRole('checkbox', {
    name: 'Acepto que el área comercial me contacte (opcional)',
  });
  await expect(seguimiento).not.toBeChecked();
  await esperarVerificacion(page);
  await page.getByRole('button', { name: 'Continuar' }).click();

  await expect(page).toHaveURL(/\/asesor$/);
  await aceptarAutorizacionSiPide(page);
  await expect(page.getByRole('heading', { name: /^Offi.*Tu asesor virtual$/ })).toBeVisible();
  await salir(page);

  // Ya registrado: la próxima vez escribe su contraseña.
  await escribirDocumento(page, { tipo: 'Persona natural', numero });
  expect(await pasoDeContrasena(page)).toBe('escribir');
  await escribirContrasena(page);
  await expect(page).toHaveURL(/\/asesor$/);
  await aceptarAutorizacionSiPide(page);
  await salir(page);
});

test('sin sesión, /asesor vuelve al inicio', async ({ page }) => {
  await page.goto('/asesor');
  await expect(page).toHaveURL(/\/$/);
});
