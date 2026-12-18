import { expect, type Page, test } from '@playwright/test';
import { primerIngreso } from './admin';

/**
 * El modelo con buscador y los precios de referencia (ADR-048), y lo cobrado por los proveedores
 * junto a lo calculado. Necesita la tabla `PrecioReferencia` con datos (el worker la llena al
 * arrancar). No cambia datos: abre y cancela la ventana del precio.
 */
test.describe.configure({ mode: 'serial' });

let pagina: Page;

test.beforeAll(async ({ browser }) => {
  pagina = await browser.newPage({ viewport: { width: 1440, height: 980 } });
  await primerIngreso(pagina);
});

test.afterAll(async () => {
  await pagina.close();
});

test('el modelo se busca, se elige con el teclado y llena las cifras de la lista pública', async () => {
  await pagina.goto('/ia/precios');
  await pagina.getByRole('button', { name: 'Registrar un precio' }).click();
  const dialogo = pagina.getByRole('dialog', { name: 'Registrar un precio' });
  await expect(dialogo).toBeVisible();

  const modelo = dialogo.getByRole('combobox', { name: 'Modelo' });
  await expect(modelo).toBeDisabled();
  await dialogo.getByLabel('Proveedor', { exact: true }).selectOption('OPENAI');
  await expect(modelo).toBeEnabled();

  await modelo.fill('5.4-mi');
  const lista = dialogo.getByRole('listbox', { name: 'Modelos de OpenAI' });
  await expect(lista).toBeVisible();
  await expect(modelo).toHaveAttribute('aria-expanded', 'true');
  const opcion = lista.getByRole('option', { name: /^gpt-5\.4-mini( |$)/ });
  await expect(opcion).toBeVisible();
  // La última opción usa lo escrito («Otro»).
  await expect(lista.getByRole('option', { name: 'Otro: usar «5.4-mi»' })).toBeVisible();

  await modelo.press('ArrowDown');
  await expect(modelo).toHaveAttribute('aria-activedescendant', /opcion-0$/);
  await modelo.press('Enter');
  await expect(modelo).toHaveValue('gpt-5.4-mini');
  await expect(lista).toBeHidden();
  await expect(dialogo).toBeVisible();

  await expect(dialogo.getByLabel(/^Entrada/)).toHaveValue('0,75');
  await expect(dialogo.getByLabel(/^Salida/)).toHaveValue('4,5');
  await expect(dialogo.getByText(/vienen de la lista pública de precios/)).toBeVisible();
  await expect(dialogo.getByRole('link', { name: /Precios de OpenAI/ })).toHaveAttribute(
    'href',
    'https://developers.openai.com/api/docs/pricing',
  );

  // Con muchas opciones, la marcada con las flechas se desplaza a la vista.
  await modelo.fill('');
  await modelo.press('ArrowDown');
  for (let i = 0; i < 11; i += 1) await modelo.press('ArrowDown');
  const marcada = await modelo.getAttribute('aria-activedescendant');
  expect(marcada).toMatch(/opcion-11$/);
  await expect(dialogo.locator(`[id="${marcada ?? ''}"]`)).toBeInViewport();
  await modelo.press('Escape');

  // Un nombre que no está: se puede usar igual, y Escape cierra solo la lista.
  await modelo.fill('gpt-que-no-existe');
  await expect(lista.getByRole('option', { name: 'Otro: usar «gpt-que-no-existe»' })).toBeVisible();
  await modelo.press('Escape');
  await expect(lista).toBeHidden();
  await expect(dialogo).toBeVisible();
  await expect(modelo).toHaveValue('gpt-que-no-existe');

  await dialogo.getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialogo).toBeHidden();
});

test('un precio sugerido abre la ventana con sus cifras', async () => {
  await pagina.goto('/ia/precios');
  await expect(pagina.getByRole('button', { name: 'Registrar un precio' })).toBeVisible();
  const sugeridos = pagina.getByRole('region', { name: 'Precios sugeridos' });
  test.skip((await sugeridos.count()) === 0, 'Esta base no tiene precios sugeridos.');
  const primero = sugeridos.getByRole('listitem').first();
  const nombre = (await primero.locator('.font-mono').first().textContent()) ?? '';
  await primero.getByRole('button', { name: /^Revisar y registrar/ }).click();
  const dialogo = pagina.getByRole('dialog', { name: 'Registrar un precio' });
  await expect(dialogo.getByRole('combobox', { name: 'Modelo' })).toHaveValue(nombre);
  await expect(dialogo.getByLabel(/^Entrada/)).not.toHaveValue('');
  await expect(dialogo.getByText(/vienen de la lista pública de precios/)).toBeVisible();
  await dialogo.getByRole('button', { name: 'Cancelar' }).click();
});

test('el gasto muestra lo cobrado por los proveedores junto a lo calculado', async () => {
  await pagina.goto('/ia/gasto');
  const cifras = pagina.getByRole('region', { name: 'Cifras del gasto' });
  await expect(cifras.getByText('Cobrado por los proveedores', { exact: true })).toBeVisible();
  await expect(cifras.getByText('Cargando…')).toBeHidden();

  await pagina.goto('/');
  await pagina.getByRole('tab', { name: 'Costos de la IA' }).click();
  await expect(pagina.getByText('Cobrado por los proveedores', { exact: true })).toBeVisible();
});
