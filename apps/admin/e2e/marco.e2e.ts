import { expect, type Page, test } from '@playwright/test';
import { codigoTotp, CONTRASENA_E2E, esperarCodigoNuevo, primerIngreso } from './admin';

/**
 * Marco del panel rediseñado (docs/11, etapa 1; ADR-039): ingreso en dos pasos, menú lateral
 * con totales y plegado recordado, menú de la cuenta con teclado, cajón en el celular y el código
 * de 6 casillas. Un solo ingreso para todas: el login cuenta intentos por IP.
 */
test.describe.configure({ mode: 'serial' });

let pagina: Page;
let correo: string;
let secreto: string;

test.beforeAll(async ({ browser }) => {
  pagina = await browser.newPage({ viewport: { width: 1440, height: 980 } });
  ({ correo, secreto } = await primerIngreso(pagina));
});

test.afterAll(async () => {
  await pagina.close();
});

test('el menú lateral marca la sección actual y muestra los totales', async () => {
  const menu = pagina.getByRole('navigation', { name: 'Secciones del panel' });
  await expect(menu.getByRole('link', { name: 'Inicio' })).toHaveAttribute('aria-current', 'page');
  await expect(menu.getByRole('link', { name: /^Listas de precios \d+$/ })).toBeVisible();
  await menu.getByRole('link', { name: /^Productos/ }).click();
  await pagina.waitForURL('/productos');
  await expect(menu.getByRole('link', { name: /^Productos/ })).toHaveAttribute(
    'aria-current',
    'page',
  );
  // El grupo de la IA se abre y sus páginas internas marcan «Agentes y claves».
  await menu.getByRole('button', { name: 'Inteligencia artificial' }).click();
  await menu.getByRole('link', { name: 'Agentes y claves' }).click();
  await pagina.waitForURL('/ia');
  await pagina.goto('/ia/precios');
  await expect(
    pagina
      .getByRole('navigation', { name: 'Secciones del panel' })
      .getByRole('link', { name: 'Agentes y claves' }),
  ).toHaveAttribute('aria-current', 'true');
});

test('el menú se pliega a 76 px y lo recuerda al recargar', async () => {
  const alternar = pagina.getByRole('button', { name: 'Menú lateral' });
  await expect(alternar).toHaveAttribute('aria-expanded', 'true');
  await alternar.click();
  const menu = pagina.getByRole('navigation', { name: 'Secciones del panel' });
  await expect(menu).toHaveCSS('width', '76px');
  await pagina.reload();
  await expect(pagina.getByRole('button', { name: 'Menú lateral' })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await pagina.getByRole('button', { name: 'Menú lateral' }).click();
  await expect(menu).toHaveCSS('width', '248px');
});

test('el menú de la cuenta se abre y se recorre con el teclado', async () => {
  const boton = pagina.getByRole('button', { name: /Mi cuenta$/ });
  await expect(boton).toContainText(correo);
  await boton.focus();
  await pagina.keyboard.press('ArrowDown');
  const menu = pagina.getByRole('menu', { name: 'Mi cuenta' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Mi cuenta' })).toBeFocused();
  await pagina.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Configuración' })).toBeFocused();
  await pagina.keyboard.press('End');
  await expect(menu.getByRole('menuitem', { name: 'Cerrar sesión' })).toBeFocused();
  await pagina.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(boton).toBeFocused();
});

test('el código de 6 casillas deja corregir un número y pegar el código entero', async () => {
  // La reautenticación pide el código en 6 casillas: se abre desde una acción sensible.
  await pagina.goto('/cuenta');
  await pagina.getByRole('tab', { name: 'Verificación en dos pasos' }).click();
  await pagina.getByRole('button', { name: 'Generar 10 códigos nuevos' }).click();
  await pagina.getByRole('button', { name: 'Sí, generar códigos nuevos' }).click();
  const dialogo = pagina.getByRole('dialog', { name: 'Confirme que es usted' });
  await expect(dialogo).toBeVisible();
  const casilla = (n: number) => dialogo.getByLabel(`Número ${n} de 6`);
  await casilla(1).click();
  await pagina.keyboard.type('123456');
  await casilla(3).click();
  await pagina.keyboard.press('Backspace');
  await expect(casilla(3)).toHaveValue('');
  await expect(casilla(4)).toHaveValue('4');
  await pagina.keyboard.type('9');
  await expect(casilla(3)).toHaveValue('9');
  // Pegar el código entero en una casilla del medio lo reparte desde la primera.
  await casilla(4).focus();
  await pagina.evaluate((texto) => {
    const destino = document.activeElement;
    const datos = new DataTransfer();
    datos.setData('text', texto);
    destino?.dispatchEvent(new ClipboardEvent('paste', { clipboardData: datos, bubbles: true }));
  }, '654 321');
  await expect(casilla(1)).toHaveValue('6');
  await expect(casilla(6)).toHaveValue('1');
  // Con la contraseña y el código vigente se confirma.
  await dialogo.getByLabel('Contraseña', { exact: true }).fill(CONTRASENA_E2E);
  await esperarCodigoNuevo();
  await casilla(1).fill(codigoTotp(secreto));
  await dialogo.getByRole('button', { name: 'Confirmar' }).click();
  await expect(dialogo).toBeHidden();
  await expect(pagina.getByRole('heading', { name: /códigos de recuperación/i })).toBeVisible();
});

test('en el celular el menú va en un cajón que se cierra al navegar', async () => {
  await pagina.setViewportSize({ width: 390, height: 844 });
  await pagina.goto('/');
  const abrir = pagina.getByRole('button', { name: 'Menú', exact: true });
  await abrir.click();
  const cajon = pagina.getByRole('dialog', { name: 'Menú del panel' });
  await expect(cajon).toBeVisible();
  await cajon.getByRole('link', { name: /^Clientes/ }).click();
  await pagina.waitForURL('/clientes');
  await expect(cajon).toBeHidden();
  await expect(pagina.locator('#contenido')).toBeFocused();
  // Sin desplazamiento horizontal en el celular.
  const ancho = await pagina.evaluate(() => document.documentElement.scrollWidth);
  expect(ancho).toBeLessThanOrEqual(390);
  await pagina.setViewportSize({ width: 1440, height: 980 });
});
