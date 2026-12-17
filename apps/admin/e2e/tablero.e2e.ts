import { expect, type Page, test } from '@playwright/test';
import { crearCotizacionDePrueba, primerIngreso } from './admin';

/**
 * Tablero del negocio del Inicio (docs/11, etapa 9; ADR-044): el periodo y los filtros, las
 * cifras, las 7 secciones con el teclado, las listas con nombres y «Descargar en Excel». Con
 * `E2E_CAPTURAS` (una carpeta fuera del repo), guarda una captura de cada sección.
 */
test.describe.configure({ mode: 'serial' });

let pagina: Page;
const CAPTURAS = process.env['E2E_CAPTURAS'];
/** Los errores de la consola del navegador mientras se usa el tablero (deben quedar en cero). */
const errores: string[] = [];

async function capturar(nombre: string) {
  if (CAPTURAS) await pagina.screenshot({ path: `${CAPTURAS}/${nombre}.png`, fullPage: true });
}

test.beforeAll(async ({ browser }) => {
  pagina = await browser.newPage({ viewport: { width: 1440, height: 980 } });
  await primerIngreso(pagina);
  crearCotizacionDePrueba();
  pagina.on('console', (mensaje) => {
    if (mensaje.type() === 'error') errores.push(mensaje.text());
  });
  pagina.on('pageerror', (error) => errores.push(error.message));
});

test.afterAll(async () => {
  await pagina.close();
});

test('el Inicio muestra el tablero con sus cifras y el periodo', async () => {
  await pagina.goto('/');
  await expect(
    pagina.getByRole('heading', { level: 1, name: 'Tablero del negocio' }),
  ).toBeVisible();
  const resumen = pagina.getByRole('region', { name: 'Resumen del periodo' });
  for (const cifra of [
    'Conversaciones',
    'Cotizaciones',
    'Valor cotizado sin IVA',
    'Costo de la IA',
  ]) {
    await expect(resumen.getByText(cifra, { exact: true })).toBeVisible();
  }
  await expect(pagina.getByText(/^Comparado con /)).toBeVisible();
  await expect(pagina.getByText('Sección 1 de 7')).toBeVisible();
  await capturar('1-embudo');
});

test('las secciones se recorren con las flechas y quedan en la dirección', async () => {
  const embudo = pagina.getByRole('tab', { name: 'Embudo' });
  await embudo.focus();
  await pagina.keyboard.press('ArrowRight');
  await expect(pagina.getByRole('tab', { name: /^Clientes potenciales/ })).toBeFocused();
  await expect(pagina.getByRole('tab', { name: /^Clientes potenciales/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await pagina.waitForURL(/seccion=potenciales/);
  await expect(pagina.getByRole('heading', { name: 'Clientes potenciales' })).toBeVisible();
  // La lista con nombres llega (o dice que no hay nadie con estos filtros).
  await expect(
    pagina
      .getByRole('table', { name: 'Para llamar hoy' })
      .or(pagina.getByText('No hay clientes con estos filtros.')),
  ).toBeVisible();
  await capturar('2-potenciales');

  await pagina.keyboard.press('End');
  await expect(pagina.getByRole('tab', { name: 'Calidad y horarios' })).toBeFocused();
  await expect(pagina.getByText('Sección 7 de 7')).toBeVisible();
  await expect(pagina.getByRole('table', { name: /^Conversaciones por día y hora/ })).toBeVisible();
  await capturar('7-atencion');
});

test('«Anterior» y «Siguiente» pasan de sección', async () => {
  await pagina.goto('/?seccion=mejores');
  await expect(
    pagina.getByRole('heading', { name: 'Mejores clientes por cotización' }),
  ).toBeVisible();
  await capturar('3-mejores');
  for (const [boton, titulo, archivo] of [
    ['Demanda', 'Demanda de productos', '4-demanda'],
    ['Costos de la IA', 'Costos de la IA', '5-costos'],
    ['Correo', 'Correo: cupo de Brevo', '6-correo'],
  ] as const) {
    await pagina.getByRole('button', { name: `Sección siguiente: ${boton}` }).click();
    await expect(pagina.getByRole('heading', { level: 2, name: titulo })).toBeVisible();
    await capturar(archivo);
  }
  await pagina.getByRole('button', { name: 'Sección anterior: Costos de la IA' }).click();
  await expect(pagina.getByRole('heading', { level: 2, name: 'Costos de la IA' })).toBeVisible();
});

test('los filtros quedan en la dirección y «Descargar en Excel» baja el archivo', async () => {
  await pagina.goto('/');
  await pagina.getByLabel('Lista', { exact: true }).selectOption('2');
  await pagina.waitForURL(/lista=2/);
  await pagina.getByLabel('Tipo de cliente').selectOption('EMPRESA');
  await pagina.waitForURL(/tipo=EMPRESA/);
  await expect(pagina.getByText(/no se pueden separar por lista/)).toBeVisible();

  const descarga = pagina.waitForEvent('download');
  await pagina.getByRole('button', { name: 'Descargar en Excel' }).click();
  expect((await descarga).suggestedFilename()).toMatch(
    /^tablero-\d{4}-\d{2}-\d{2}-a-\d{4}-\d{2}-\d{2}\.xlsx$/,
  );
  await expect(
    pagina.getByRole('status').filter({ hasText: /^Se descargó tablero-/ }),
  ).toBeVisible();
});

test('en el celular las secciones se deslizan y nada se sale de la pantalla', async () => {
  await pagina.setViewportSize({ width: 390, height: 844 });
  await pagina.goto('/?seccion=demanda');
  await expect(
    pagina.getByRole('heading', { level: 2, name: 'Demanda de productos' }),
  ).toBeVisible();
  const ancho = await pagina.evaluate(() => document.documentElement.scrollWidth);
  expect(ancho).toBeLessThanOrEqual(390);
  await capturar('celular-demanda');
  await pagina.setViewportSize({ width: 1440, height: 980 });
});

test('el tablero no deja errores en la consola', () => {
  expect(errores).toEqual([]);
});
