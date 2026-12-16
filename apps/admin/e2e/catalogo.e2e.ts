import { expect, type Page, test } from '@playwright/test';
import { codigoTotp, CONTRASENA_E2E, esperarCodigoNuevo, primerIngreso } from './admin';

/**
 * Productos y listas de precios rediseñados (docs/11, etapa 2): filtros en vivo, precio en la
 * celda, «Nuevo producto» con sus precios, «Eliminar» u «Ocultarlo», la ficha con «Cambiar
 * precios» y el detalle de la lista. Crea su propio producto con una referencia única.
 */
test.describe.configure({ mode: 'serial' });

let pagina: Page;
let secreto: string;
const REFERENCIA = `E2E ${Date.now()}`;

/** Confirma con contraseña y código si el panel lo pide (reautenticación). */
async function confirmarIdentidad() {
  const dialogo = pagina.getByRole('dialog', { name: 'Confirme que es usted' });
  await dialogo.waitFor();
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

test('«Nuevo producto» pide los datos y crea el producto con el precio de cada lista', async () => {
  await pagina.goto('/productos');
  // Con las listas cargadas (las columnas de precio): antes, el botón avisa que aún cargan.
  await pagina.getByRole('columnheader', { name: 'Lista 1' }).waitFor();
  await pagina.getByRole('button', { name: 'Nuevo producto' }).click();
  const dialogo = pagina.getByRole('dialog', { name: 'Nuevo producto' });
  await expect(dialogo.getByLabel('Referencia')).toBeFocused();
  await dialogo.getByRole('button', { name: 'Crear producto' }).click();
  await expect(dialogo.getByLabel('Referencia')).toHaveAttribute('aria-invalid', 'true');
  await expect(dialogo.getByLabel('Referencia')).toBeFocused();

  await dialogo.getByLabel('Referencia').fill(REFERENCIA);
  await dialogo.getByLabel('Nombre').fill('Silla de prueba e2e');
  await dialogo.getByLabel('Unidades en stock').fill('7');
  await dialogo.getByLabel('Precio lista 1, sin IVA').fill('410.000');
  await dialogo.getByLabel('Precio lista 2, sin IVA').fill('380000');
  await dialogo.getByLabel('Descripción').fill('Silla de prueba para las pruebas e2e del panel.');
  await dialogo.getByRole('button', { name: 'Crear producto' }).click();
  await expect(dialogo).toBeHidden();
  await expect(pagina.getByText(`${REFERENCIA} creado. Queda en la auditoría.`)).toBeVisible();
});

test('la búsqueda filtra al escribir, sin botón, y el precio se cambia en su celda', async () => {
  await expect(pagina.getByRole('button', { name: 'Filtrar' })).toHaveCount(0);
  await pagina.getByLabel('Buscar').fill(REFERENCIA);
  await expect(pagina).toHaveURL(/q=E2E/);
  const filas = pagina.locator('tbody tr');
  await expect(filas).toHaveCount(1);
  await expect(filas.first()).toContainText('$410.000');
  await expect(pagina.getByLabel('Buscar')).toBeFocused();

  // Al escribir letra por letra, con pausas, la dirección no pisa lo que se escribe (el espacio).
  const buscar = pagina.getByLabel('Buscar');
  await buscar.fill('');
  await buscar.pressSequentially('E2E ');
  await expect(pagina).toHaveURL(/q=E2E(&|$)/);
  await buscar.pressSequentially(REFERENCIA.slice('E2E '.length));
  await expect(buscar).toHaveValue(REFERENCIA);
  await expect(filas).toHaveCount(1);

  // Esc cancela sin guardar.
  const celda = pagina.getByRole('button', {
    name: `Cambiar el precio de lista 1 de ${REFERENCIA}`,
  });
  await celda.click();
  const campo = pagina.getByLabel(`Lista 1 de ${REFERENCIA}`);
  await expect(campo).toBeFocused();
  await campo.fill('999');
  await pagina.keyboard.press('Escape');
  await expect(celda).toBeFocused();
  await expect(celda).toHaveText(/^\$410\.000\. /);

  // Enter guarda; un valor que no es precio no se envía.
  await celda.click();
  await campo.fill('abc');
  await pagina.keyboard.press('Enter');
  await expect(pagina.getByText('Escriba el precio en pesos, sin decimales.')).toBeVisible();
  await campo.fill('420000');
  await pagina.keyboard.press('Enter');
  await expect(celda).toHaveText(/^\$420\.000\. /);
  await expect(celda).toBeFocused();
  await expect(
    pagina.getByText(`Precio de ${REFERENCIA} guardado. Queda en la auditoría.`),
  ).toBeVisible();
});

test('la ficha cambia los precios juntos y muestra el precio con IVA', async () => {
  await pagina.getByRole('link', { name: REFERENCIA }).click();
  await pagina.getByRole('heading', { name: 'Datos del catálogo' }).waitFor();
  const precios = pagina.getByRole('region', { name: `Precios de ${REFERENCIA}` });
  await expect(precios).toContainText('$420.000');
  await expect(precios).toContainText('$499.800');

  await pagina.getByRole('button', { name: 'Cambiar precios' }).click();
  const dialogo = pagina.getByRole('dialog', { name: `Precios de ${REFERENCIA}` });
  const lista1 = dialogo.getByLabel(/^Lista 1 ·/);
  await expect(lista1).toBeFocused();
  await lista1.fill('500000');
  await expect(dialogo.getByText('Con IVA: $595.000')).toBeVisible();
  await dialogo.getByLabel(/^Lista 2 ·/).fill('450000');
  await dialogo.getByRole('button', { name: 'Guardar precios' }).click();
  await expect(dialogo).toBeHidden();
  await expect(pagina.getByText('Precios guardados. Quedan en la auditoría.')).toBeVisible();
  await expect(precios).toContainText('$500.000');
  await expect(precios).toContainText('$450.000');
});

test('un producto que no se ha cotizado se elimina tras confirmar la identidad', async () => {
  await pagina.getByRole('button', { name: 'Eliminar producto…' }).click();
  const dialogo = pagina.getByRole('alertdialog', { name: `¿Eliminar ${REFERENCIA}?` });
  await expect(dialogo.getByRole('button', { name: 'Cancelar' })).toBeFocused();
  await dialogo.getByRole('button', { name: 'Eliminar' }).click();
  await confirmarIdentidad();
  await pagina.waitForURL('/productos');
});

test('un producto en un paquete no se elimina: se ofrece ocultarlo', async () => {
  // A-NOVA está en un paquete en los datos de prueba.
  await pagina.goto('/productos?q=A-NOVA');
  await pagina.getByRole('button', { name: 'Eliminar A-NOVA', exact: true }).click();
  const dialogo = pagina.getByRole('alertdialog', { name: 'A-NOVA no se puede eliminar' });
  await expect(dialogo).toContainText('paquete');
  await expect(dialogo.getByRole('button', { name: /Ocultarlo|Cerrar/ })).toBeVisible();
  await pagina.keyboard.press('Escape');
  await expect(dialogo).toBeHidden();
});

test('el detalle de la lista cambia un precio en su celda', async () => {
  await pagina.goto('/listas');
  await pagina.getByRole('link', { name: /^Lista 1 ·/ }).click();
  await pagina.getByRole('heading', { name: 'Productos y paquetes' }).waitFor();
  await pagina.getByLabel('Buscar').fill('BAD300B');
  await expect(pagina.locator('tbody tr')).toHaveCount(1);
  const celda = pagina.getByRole('button', { name: 'Cambiar el precio de BAD300B en la lista 1' });
  const antes = (await celda.textContent()) ?? '';
  await celda.click();
  await expect(pagina.getByRole('button', { name: 'Quitar el precio de BAD300B' })).toBeVisible();
  await pagina.keyboard.press('Escape');
  await expect(celda).toHaveText(antes);
});

test('en el celular, Productos se ve sin desbordar la página', async () => {
  await pagina.setViewportSize({ width: 390, height: 844 });
  await pagina.goto('/productos');
  await pagina.getByRole('region', { name: 'Productos' }).waitFor();
  const ancho = await pagina.evaluate(() => document.documentElement.scrollWidth);
  expect(ancho).toBeLessThanOrEqual(390);
});
