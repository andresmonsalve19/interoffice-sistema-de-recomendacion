import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { codigoTotp, CONTRASENA_E2E, esperarCodigoNuevo, primerIngreso } from './admin';

/**
 * Importaciones rediseñadas (docs/11, etapa 4): el asistente por pasos, la guía del archivo, la
 * vista previa con errores por fila, aplicar con reautenticación y descartar. Necesita, además de
 * la API, el worker de importaciones (`apps/worker`, `src/importaciones.ts`) con la misma
 * `IMPORTACIONES_DIR`. Sube listas con dos productos de la semilla y precios al azar.
 */
test.describe.configure({ mode: 'serial' });

// El panel no depende de exceljs: se toma el del paquete de importación para armar los Excel.
const requerir = createRequire(
  join(import.meta.dirname, '../../../packages/importacion/package.json'),
);
interface Hoja {
  addRow(fila: (string | number)[]): unknown;
}
interface Libro {
  addWorksheet(nombre: string): Hoja;
  xlsx: { writeFile(ruta: string): Promise<void> };
}
const ExcelJS = requerir('exceljs') as { Workbook: new () => Libro };

let pagina: Page;
let secreto: string;
const ARCHIVO = 'Arrastre el archivo aquí o elíjalo';

/** Una lista de precios como la plantilla: títulos, una sección y los productos. */
async function lista(nombre: string, filas: (string | number)[][]): Promise<string> {
  const libro = new ExcelJS.Workbook();
  const hoja = libro.addWorksheet('LISTA DE PRECIOS');
  hoja.addRow(['GRUPO', 'CODIGO', 'REFERENCIA', 'DESCRIPCION', 'VALOR UNITARIO']);
  hoja.addRow(['SILLAS E2E']);
  for (const fila of filas) hoja.addRow(['', ...fila]);
  const ruta = test.info().outputPath(nombre);
  await libro.xlsx.writeFile(ruta);
  return ruta;
}
const azar = () => 200_000 + Math.floor(Math.random() * 90_000) * 10;

async function confirmarIdentidad() {
  const dialogo = pagina.getByRole('dialog', { name: 'Confirme que es usted' });
  await dialogo.waitFor();
  await dialogo.getByLabel('Contraseña', { exact: true }).fill(CONTRASENA_E2E);
  await esperarCodigoNuevo();
  await dialogo.getByLabel('Número 1 de 6').fill(codigoTotp(secreto));
  await dialogo.getByRole('button', { name: 'Confirmar' }).click();
}

/** Del paso 1 al 2 con la lista 2 elegida, y sube el archivo. */
async function subirLista2(ruta: string) {
  await pagina.goto('/importaciones');
  await pagina.getByRole('radio', { name: /Precios de una lista/ }).check();
  const selector = pagina.getByLabel('Lista', { exact: true });
  const valor = await selector.locator('option', { hasText: /^Lista 2/ }).getAttribute('value');
  await selector.selectOption(valor ?? '');
  await pagina.getByRole('button', { name: 'Continuar' }).click();
  await expect(pagina.getByRole('heading', { name: /^Archivo de Excel/ })).toBeFocused();
  await pagina.getByLabel(ARCHIVO).setInputFiles(ruta);
  await pagina.getByRole('button', { name: 'Subir y revisar' }).click();
  await pagina.getByRole('heading', { name: /^Resumen/ }).waitFor({ timeout: 60_000 });
}

test.beforeAll(async ({ browser }) => {
  pagina = await browser.newPage({ viewport: { width: 1440, height: 980 } });
  ({ secreto } = await primerIngreso(pagina));
});

test.afterAll(async () => {
  await pagina.close();
});

test('el primer paso trae la lista 1, la guía cambia con el tipo y el stock va en un solo modo', async () => {
  await pagina.goto('/importaciones');
  await expect(
    pagina
      .getByRole('list', { name: 'Pasos' })
      .getByRole('listitem')
      .filter({ hasText: 'Qué va a importar' }),
  ).toHaveAttribute('aria-current', 'step');
  await expect(pagina.getByLabel('Lista', { exact: true })).toHaveValue(/.+/);
  await expect(pagina.getByLabel('Lista', { exact: true }).locator('option:checked')).toHaveText(
    /^Lista 1/,
  );

  // Las pestañas de la guía se recorren con las flechas.
  const pasoAPaso = pagina.getByRole('tab', { name: 'Paso a paso' });
  await pasoAPaso.focus();
  await pagina.keyboard.press('ArrowRight');
  await expect(pagina.getByRole('tab', { name: 'Nombre y formato' })).toBeFocused();
  await expect(pagina.getByRole('tab', { name: 'Nombre y formato' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(
    pagina.getByRole('tabpanel').getByText('plantilla-lista-precios.xlsx'),
  ).toBeVisible();

  await pagina.getByRole('radio', { name: /Stock/ }).check();
  await expect(
    pagina.getByRole('heading', { name: 'Cómo preparar el archivo · Stock' }),
  ).toBeVisible();
  await expect(pagina.getByLabel('Lista', { exact: true })).toHaveCount(0);
  await expect(pagina.getByLabel('Modo')).toHaveCount(0);
  await expect(
    pagina.getByText('El stock se importa siempre así.', { exact: false }),
  ).toBeVisible();

  const descarga = pagina.waitForEvent('download');
  await pagina.getByRole('button', { name: 'Descargar plantilla-stock.xlsx' }).click();
  expect((await descarga).suggestedFilename()).toBe('plantilla-stock.xlsx');
  await expect(pagina.getByText('Se descargó plantilla-stock.xlsx.')).toBeVisible();
});

test('un archivo con errores no se aplica y «Ya lo corregí» vuelve al archivo', async () => {
  await subirLista2(
    await lista('con-error.xlsx', [
      ['001-0102-000273', 'KAN (GR)', 'SILLA E2E', azar()],
      ['001-0102-000300', 'MILO GR', 'SILLA E2E', 450000.5],
    ]),
  );
  const errores = pagina.getByRole('region', { name: 'Errores por fila' });
  await expect(errores.getByRole('row', { name: /^4 / })).toContainText('decimales');
  await expect(pagina.getByRole('button', { name: 'Aplicar', exact: true })).toBeDisabled();

  await pagina.getByRole('link', { name: 'Ya lo corregí: subir otra vez' }).click();
  await expect(
    pagina.getByRole('heading', { name: 'Archivo de Excel · Precios de una lista' }),
  ).toBeVisible();
  await expect(
    pagina
      .getByRole('list', { name: 'Pasos' })
      .getByRole('listitem')
      .filter({ hasText: 'Archivo' }),
  ).toHaveAttribute('aria-current', 'step');
});

test('la vista previa muestra antes y después, y se aplica tras confirmar la identidad', async () => {
  const precio = azar();
  await subirLista2(
    await lista('lista-2-e2e.xlsx', [['001-0102-000273', 'KAN (GR)', 'SILLA E2E', precio]]),
  );
  const cambios = pagina.getByRole('region', { name: 'Lo que cambiaría' });
  const fila = cambios.getByRole('row', { name: /KAN \(GR\)/ });
  await expect(fila).toContainText('001-0102-000273');
  await expect(fila).toContainText(`$${precio.toLocaleString('es-CO')}`);

  await pagina.getByRole('button', { name: 'Aplicar', exact: true }).click();
  const dialogo = pagina.getByRole('dialog', { name: '¿Aplicar la importación?' });
  await expect(dialogo).toContainText('Se cambia 1 precio de la lista 2. Queda en la auditoría.');
  await dialogo.getByRole('button', { name: 'Aplicar', exact: true }).click();
  await confirmarIdentidad();

  await expect(pagina.locator('b', { hasText: 'Se aplicó la importación.' })).toBeVisible({
    timeout: 60_000,
  });
  await expect(
    pagina.getByText('1 precio de la lista 2 cambió. La IA ya cotiza con él.'),
  ).toBeVisible();
  await expect(pagina.getByRole('link', { name: 'Ver la lista 2' })).toBeVisible();

  // Queda en «Importaciones anteriores» y se puede abrir.
  await pagina.getByRole('link', { name: 'Nueva importación' }).click();
  const anteriores = pagina.getByRole('region', { name: 'Importaciones anteriores' });
  await anteriores
    .getByRole('link', { name: /lista-2-e2e\.xlsx/ })
    .first()
    .click();
  await expect(
    pagina.getByRole('heading', { name: 'Importación de precios de una lista' }),
  ).toBeVisible();
  await expect(pagina.getByRole('region', { name: 'Cambios aplicados' })).toContainText('KAN (GR)');
});

test('«Descartar» no aplica nada y vuelve al primer paso', async () => {
  await subirLista2(
    await lista('descartar.xlsx', [['001-0102-000300', 'MILO GR', 'SILLA E2E', azar()]]),
  );
  await pagina.getByRole('button', { name: 'Descartar' }).click();
  await expect(pagina.getByText('Se descartó la importación: no cambió nada.')).toBeVisible();
  await expect(pagina).toHaveURL(/\/importaciones$/);
  await expect(pagina.getByRole('heading', { name: 'Qué va a importar' })).toBeVisible();
});

test('en el celular, Importaciones se ve sin desbordar la página', async () => {
  await pagina.setViewportSize({ width: 390, height: 844 });
  await pagina.goto('/importaciones');
  await pagina.getByRole('heading', { name: 'Importaciones anteriores' }).waitFor();
  expect(await pagina.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    390,
  );
});
