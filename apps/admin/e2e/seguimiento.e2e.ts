import { expect, type Page, test } from '@playwright/test';
import { crearCotizacionDePrueba, primerIngreso } from './admin';

/**
 * Seguimiento rediseñado (docs/11, etapa 6): conversaciones, cotizaciones y la venta de una
 * cotización. La venta se marca en una cotización ficticia que crea la prueba.
 */
test.describe.configure({ mode: 'serial' });

let pagina: Page;
let cotizacionId: string;

test.beforeAll(async ({ browser }) => {
  pagina = await browser.newPage({ viewport: { width: 1440, height: 980 } });
  await primerIngreso(pagina);
  cotizacionId = crearCotizacionDePrueba();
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

test('la venta de una cotización se marca y la lista la filtra', async () => {
  await pagina.goto('/cotizaciones');
  await expect(pagina.getByRole('heading', { level: 1, name: 'Cotizaciones' })).toBeVisible();
  await pagina.goto(`/cotizaciones/${cotizacionId}`);
  await expect(pagina.getByRole('heading', { level: 1, name: /^Cotización N\.º/ })).toBeVisible();

  const venta = pagina
    .locator('section')
    .filter({ has: pagina.getByRole('heading', { name: 'Venta', exact: true }) });
  const estado = venta.getByLabel('¿Cómo va la venta?');
  await expect(estado).toHaveValue('SIN_MARCAR');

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
  await expect(venta.getByRole('status')).toHaveText('Se guardó la venta: Perdida.');
  await expect(venta.getByText(/^Marcada el /)).toBeVisible();

  // El filtro de la lista la encuentra.
  await pagina.goto('/cotizaciones?venta=PERDIDA');
  await expect(
    pagina
      .getByRole('table', { name: 'Cotizaciones' })
      .locator(`a[href="/cotizaciones/${cotizacionId}"]`),
  ).toBeVisible();
});

test('la auditoría muestra el cambio de la venta y despliega sus cambios', async () => {
  await pagina.goto(`/auditoria?accion=cotizacion.venta_cambiada&entidadId=${cotizacionId}`);
  await expect(pagina.getByRole('status').filter({ hasText: /^\d+ registros?/ })).toBeVisible();
  const tabla = pagina.getByRole('table', { name: 'Registros de auditoría' });
  const boton = tabla.getByRole('button', { name: /^\d+ cambios?/ }).first();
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
