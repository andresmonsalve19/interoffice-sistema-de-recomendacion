import { expect, type Page, test } from '@playwright/test';
import { primerIngreso } from './admin';

/**
 * Seguimiento rediseñado (docs/11, etapa 6): conversaciones, cotizaciones y la venta de una
 * cotización. La venta se marca y se deja otra vez «Sin marcar», como estaba.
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

test('las conversaciones se filtran en vivo y dicen cuántas quedan', async () => {
  await pagina.goto('/conversaciones');
  await expect(pagina.getByRole('heading', { level: 1, name: 'Conversaciones' })).toBeVisible();
  await pagina.getByLabel('Estado').selectOption('CERRADA');
  await pagina.waitForURL(/estado=CERRADA/);
  await expect(pagina.getByRole('status').filter({ hasText: /conversaci/ })).toHaveText(
    /^\d+ conversaci(ón|ones)\.$/,
  );
});

test('la venta de una cotización se marca, se filtra y vuelve a «Sin marcar»', async () => {
  await pagina.goto('/cotizaciones');
  await expect(pagina.getByRole('heading', { level: 1, name: 'Cotizaciones' })).toBeVisible();
  // Espera la tabla: el conteo aparece cuando llegan las filas.
  await expect(pagina.getByText(/^\d+ cotizaci(ón|ones)\./)).toBeVisible();
  const primera = pagina.getByRole('table', { name: 'Cotizaciones' }).getByRole('link').first();
  test.skip((await primera.count()) === 0, 'No hay cotizaciones en esta base.');
  await primera.click();
  await pagina.waitForURL(/\/cotizaciones\/[0-9a-f-]{36}$/);

  const venta = pagina
    .locator('section')
    .filter({ has: pagina.getByRole('heading', { name: 'Venta', exact: true }) });
  const estado = venta.getByLabel('¿Cómo va la venta?');
  const inicial = await estado.inputValue();

  // «Perdida» pide el motivo antes de ir al servidor, y lo enfoca.
  await estado.selectOption('PERDIDA');
  const motivo = venta.getByLabel('¿Por qué se perdió?');
  await venta.getByRole('button', { name: 'Guardar la venta' }).click();
  await expect(motivo).toBeFocused();
  await expect(venta.getByText('Elija por qué se perdió.')).toBeVisible();

  // «Otro» pide una nota corta.
  await motivo.selectOption('OTRO');
  await venta.getByRole('button', { name: 'Guardar la venta' }).click();
  const nota = venta.getByLabel('Nota corta');
  await expect(nota).toBeFocused();
  await nota.fill('Cerró el local');
  await venta.getByRole('button', { name: 'Guardar la venta' }).click();
  await expect(venta.getByRole('status')).toHaveText('Guardado: perdida.');
  await expect(venta.getByText(/^Marcada el /)).toBeVisible();

  // El filtro de la lista la encuentra.
  const id = pagina.url().split('/').pop() ?? '';
  await pagina.goto('/cotizaciones?venta=PERDIDA');
  await expect(
    pagina.getByRole('table', { name: 'Cotizaciones' }).locator(`a[href="/cotizaciones/${id}"]`),
  ).toBeVisible();

  // Se deja como estaba.
  await pagina.goto(`/cotizaciones/${id}`);
  await estado.selectOption(inicial);
  if (inicial === 'PERDIDA') await motivo.selectOption({ index: 1 });
  await venta.getByRole('button', { name: 'Guardar la venta' }).click();
  await expect(venta.getByRole('status')).toHaveText(/^Guardado: /);
});

test('la auditoría muestra el cambio de la venta y despliega sus cambios', async () => {
  await pagina.goto('/auditoria?accion=cotizacion.venta_cambiada');
  await expect(pagina.getByRole('status').filter({ hasText: /^\d+ registros?/ })).toBeVisible();
  const tabla = pagina.getByRole('table', { name: 'Registros de auditoría' });
  const boton = tabla.getByRole('button', { name: /^\d+ cambios?/ }).first();
  test.skip((await boton.count()) === 0, 'No hay cambios de venta en esta base.');
  await expect(boton).toHaveAttribute('aria-expanded', 'false');
  await boton.click();
  const abierto = tabla.getByRole('button', { name: 'Ocultar los cambios' });
  await expect(abierto).toHaveAttribute('aria-expanded', 'true');
  await expect(tabla.getByText('Estado', { exact: true }).first()).toBeVisible();
  // La nota nunca se guarda en la auditoría, solo que tenía texto.
  await expect(tabla.getByText('Cerró el local')).toHaveCount(0);
  await abierto.click();
  await expect(tabla.getByRole('button', { name: 'Ocultar los cambios' })).toHaveCount(0);
});
