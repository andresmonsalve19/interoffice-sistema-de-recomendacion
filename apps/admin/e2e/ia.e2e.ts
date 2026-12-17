import { expect, type Page, test } from '@playwright/test';
import { primerIngreso } from './admin';

/**
 * Inteligencia artificial rediseñada (docs/11, etapa 5): las pestañas, la clave en un diálogo,
 * el periodo del gasto con su calendario y las propuestas con su filtro. No cambia datos: abre y
 * cancela los diálogos.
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

test('las pestañas de la IA marcan la actual y llevan a cada sección', async () => {
  await pagina.goto('/ia');
  const pestanas = pagina.getByRole('navigation', { name: 'Secciones de la IA' });
  await expect(pestanas.getByRole('link', { name: 'Agentes' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(pagina.getByRole('table', { name: /Agentes/ })).toBeVisible();

  for (const [nombre, ruta] of [
    ['Claves', '/ia/claves'],
    ['Precios de los modelos', '/ia/precios'],
    ['Casos exitosos', '/ia/casos'],
  ] as const) {
    await pestanas.getByRole('link', { name: nombre }).click();
    await pagina.waitForURL(ruta);
    await expect(pestanas.getByRole('link', { name: nombre })).toHaveAttribute(
      'aria-current',
      'page',
    );
  }
});

test('guardar una clave abre su diálogo con el foco en el campo y se cancela', async () => {
  await pagina.goto('/ia/claves');
  const boton = pagina.getByRole('button', { name: /^(Guardar|Cambiar) clave/ }).first();
  await boton.click();
  const dialogo = pagina.getByRole('dialog', { name: /^(Guardar|Cambiar) la clave de/ });
  await expect(dialogo).toBeVisible();
  await expect(dialogo.getByRole('textbox')).toBeFocused();
  await pagina.keyboard.press('Escape');
  await expect(dialogo).toBeHidden();
  await expect(boton).toBeFocused();
});

test('la página del agente muestra el modelo, la prueba y el prompt', async () => {
  await pagina.goto('/ia');
  await pagina
    .getByRole('link', { name: /Asesor/ })
    .first()
    .click();
  await pagina.waitForURL('/ia/ASESOR');
  await expect(pagina.getByRole('link', { name: 'Volver a Agentes y claves' })).toBeVisible();
  await expect(pagina.getByRole('heading', { level: 1, name: /Asesor/ })).toBeVisible();
  await expect(pagina.getByRole('heading', { name: 'Modelo' })).toBeVisible();
  await expect(pagina.getByRole('heading', { name: /^Prompt/ })).toBeVisible();
  await expect(pagina.getByRole('table', { name: /Versiones del prompt/ })).toBeVisible();
});

test('el periodo del gasto se elige en el calendario y queda en la dirección', async () => {
  await pagina.goto('/ia/gasto');
  const selector = pagina.getByRole('button', { name: /Este mes/ });
  await selector.click();
  const panel = pagina.getByRole('dialog', { name: 'Elegir el periodo' });
  await expect(panel).toBeVisible();
  // El foco va al periodo marcado, no al primero de la lista.
  await expect(panel.locator('input[type=radio]:focus')).toBeChecked();

  // Escape cancela sin cambiar el periodo.
  await pagina.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(selector).toBeFocused();

  await selector.click();
  // Un clic en el texto de un periodo no cierra la ventana.
  await panel
    .getByRole('radiogroup', { name: 'Periodos rápidos' })
    .getByText('Mes pasado', { exact: true })
    .click();
  await expect(panel).toBeVisible();
  await panel
    .getByRole('radiogroup', { name: 'Periodos rápidos' })
    .getByRole('radio', { name: 'Últimos 7 días' })
    .check();
  await panel.getByRole('button', { name: 'Aplicar' }).click();
  await expect(panel).toBeHidden();
  await pagina.waitForURL(/periodo=d7/);
  await expect(pagina.getByRole('button', { name: /Últimos 7 días/ })).toBeVisible();
  await expect(pagina.getByRole('heading', { name: /^Gasto por día/ })).toBeVisible();

  // Sin comparar: la dirección lo guarda y el texto lo dice.
  await pagina.getByRole('button', { name: /Últimos 7 días/ }).click();
  await panel.getByRole('checkbox', { name: 'Comparar con el periodo anterior' }).uncheck();
  await panel.getByRole('button', { name: 'Aplicar' }).click();
  await pagina.waitForURL(/comparar=0/);
  await expect(pagina.getByText('Sin comparar')).toBeVisible();
});

test('un periodo de más de 400 días en la dirección vuelve a «Este mes»', async () => {
  await pagina.goto('/ia/gasto?periodo=pers&desde=2024-01-01&hasta=2026-01-01');
  await expect(pagina.getByRole('button', { name: /Este mes/ })).toBeVisible();
  await expect(pagina.getByText('Sin conexión')).toHaveCount(0);
});

test('las propuestas se filtran por estado y conservan el filtro en la dirección', async () => {
  await pagina.goto('/ia/propuestas');
  await expect(
    pagina.getByRole('heading', { level: 1, name: 'Propuestas del optimizador' }),
  ).toBeVisible();
  await pagina.getByLabel('Estado').selectOption('PENDIENTE');
  await pagina.getByRole('button', { name: 'Filtrar' }).click();
  await pagina.waitForURL(/estado=PENDIENTE/);
  await expect(pagina.getByRole('status').filter({ hasText: /propuesta/ })).toBeVisible();
});
