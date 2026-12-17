import { expect, type Page, test } from '@playwright/test';
import {
  aceptarAutorizacionSiPide,
  CONTRASENA_E2E,
  esperarVerificacion,
  prepararContexto,
} from './entrar';
import { esperarCorreo } from './mailpit';

/**
 * «Crear una cuenta» desde el inicio y recuperar la contraseña con el enlace del correo
 * (ADR-038, context/12 B92). Cada corrida registra una cédula nueva con el prefijo 999 de los
 * datos ficticios, y el correo llega a Mailpit.
 */

const ASUNTO_ENLACE = 'Cambie su contraseña de Interoffice';
const ASUNTO_CAMBIADA = 'Se cambió la contraseña de su cuenta en Interoffice';
const CONTRASENA_NUEVA = 'nube-roja-escalera-41';

async function salir(pagina: Page) {
  await pagina.getByRole('button', { name: 'Salir' }).click();
  await expect(pagina).toHaveURL(/\/$/);
}

test.beforeEach(({ context }) => prepararContexto(context));

test('crea la cuenta desde el inicio, olvida la contraseña y la cambia con el enlace', async ({
  page,
}) => {
  const numero = `999${String(Date.now()).slice(-7)}`;
  const correo = `recupera.e2e.${numero}@example.com`;

  // Inicio: iniciar sesión y, aparte, crear una cuenta.
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Le damos la bienvenida' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Iniciar sesión' })).toBeVisible();
  await page.getByRole('button', { name: 'Crear una cuenta' }).click();

  const titulo = page.getByRole('heading', { name: 'Cree su cuenta' });
  await expect(titulo).toBeVisible();
  await expect(titulo).toBeFocused();
  await expect(page).toHaveTitle('Cree su cuenta · Asesor Interoffice');
  // El documento se escribe en el mismo formulario.
  await page.getByLabel('Tipo de documento').selectOption('CC');
  await page.getByRole('textbox', { name: 'Número de documento' }).fill(numero);
  await page.getByRole('textbox', { name: 'Nombre completo' }).fill('Prueba Recuperación');
  await page.getByRole('textbox', { name: 'Correo electrónico' }).fill(correo);
  await page.getByLabel('Contraseña', { exact: true }).fill(CONTRASENA_E2E);
  await page.getByLabel('Repita la contraseña').fill(CONTRASENA_E2E);
  await page
    .getByRole('checkbox', { name: 'Acepto la autorización de tratamiento de datos personales' })
    .check();
  await esperarVerificacion(page);
  await page.getByRole('button', { name: 'Crear mi cuenta' }).click();
  await expect(page).toHaveURL(/\/asesor$/);
  await aceptarAutorizacionSiPide(page);
  await salir(page);

  // Olvidó la contraseña: desde el paso de la contraseña pide el enlace.
  await page.getByLabel('Tipo de documento').selectOption('CC');
  await page.getByRole('textbox', { name: 'Número de documento' }).fill(numero);
  await esperarVerificacion(page);
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await expect(page.getByRole('heading', { name: 'Escriba su contraseña' })).toBeVisible();
  await page.getByRole('button', { name: '¿Olvidó su contraseña?' }).click();

  await expect(page.getByRole('heading', { name: 'Recupere su contraseña' })).toBeVisible();
  // El documento ya escrito sigue en el campo.
  await expect(page.getByRole('textbox', { name: 'Número de documento' })).toHaveValue(numero);
  const desde = new Date();
  await esperarVerificacion(page);
  await page.getByRole('button', { name: 'Enviarme el enlace' }).click();
  await expect(page.getByRole('heading', { name: 'Revise su correo' })).toBeVisible();
  await expect(page.getByText(/sirve por 30 minutos/)).toBeVisible();

  const mensaje = await esperarCorreo(correo, ASUNTO_ENLACE, desde);
  const enlace = /https?:\/\/\S+\/restablecer#[A-Za-z0-9_-]{43}/.exec(mensaje.texto)?.[0];
  expect(enlace).toBeDefined();
  const ruta = new URL(enlace!);

  // El enlace abre la página, que borra el token de la barra de direcciones.
  await page.goto(`${ruta.pathname}${ruta.hash}`);
  await expect(page.getByRole('heading', { name: 'Cree una contraseña nueva' })).toBeVisible();
  await expect(page).toHaveURL(/\/restablecer$/);
  // Dice de qué cuenta es, enmascarado: un enlace ajeno se reconoce.
  await expect(
    page.getByText(`Cédula de ciudadanía terminada en ${numero.slice(-3)}`),
  ).toBeVisible();

  // Corta y distinta: cada casilla dice qué falta.
  await page.getByLabel('Contraseña nueva').fill('corta');
  await page.getByLabel('Repita la contraseña').fill('otra');
  await page.getByRole('button', { name: 'Guardar y entrar' }).click();
  await expect(page.getByText('Debe tener al menos 8 caracteres.')).toBeVisible();
  await expect(page.getByText('No coincide con la contraseña.')).toBeVisible();
  await expect(page.getByLabel('Contraseña nueva')).toBeFocused();

  await page.getByLabel('Contraseña nueva').fill(CONTRASENA_NUEVA);
  await page.getByLabel('Repita la contraseña').fill(CONTRASENA_NUEVA);
  await page.getByRole('button', { name: 'Guardar y entrar' }).click();
  await expect(page).toHaveURL(/\/asesor$/);
  await aceptarAutorizacionSiPide(page);
  const aviso = await esperarCorreo(correo, ASUNTO_CAMBIADA, desde);
  expect(aviso.texto).not.toContain(CONTRASENA_NUEVA);
  await salir(page);

  // El mismo enlace ya no sirve: ofrece pedir otro.
  await page.goto(`${ruta.pathname}${ruta.hash}`);
  await expect(page.getByRole('heading', { name: 'Este enlace ya no sirve' })).toBeVisible();
  await page.getByRole('link', { name: 'Pedir un enlace nuevo' }).click();
  await expect(page.getByRole('heading', { name: 'Recupere su contraseña' })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);

  // Entra con la contraseña nueva.
  await page.getByRole('button', { name: 'Volver a iniciar sesión' }).click();
  await page.getByLabel('Tipo de documento').selectOption('CC');
  await page.getByRole('textbox', { name: 'Número de documento' }).fill(numero);
  await esperarVerificacion(page);
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await page.getByLabel('Contraseña', { exact: true }).fill(CONTRASENA_NUEVA);
  await esperarVerificacion(page);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page).toHaveURL(/\/asesor$/);
  await aceptarAutorizacionSiPide(page);
  await salir(page);
});

test('en «Cree su cuenta», «Iniciar sesión» vuelve al inicio', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Crear una cuenta' }).click();
  await expect(page.getByRole('heading', { name: 'Cree su cuenta' })).toBeVisible();
  // «¿Ya tiene cuenta?» vuelve al inicio.
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await expect(page.getByRole('heading', { name: 'Le damos la bienvenida' })).toBeVisible();
});

test('un enlace incompleto no se revisa: pide otro', async ({ page }) => {
  await page.goto('/restablecer#incompleto');
  await expect(page.getByRole('heading', { name: 'Este enlace ya no sirve' })).toBeVisible();
  await expect(page).toHaveURL(/\/restablecer$/);
});
