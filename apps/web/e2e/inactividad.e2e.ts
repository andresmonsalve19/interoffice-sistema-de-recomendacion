import { totalesDe } from '@interoffice/shared';
import { expect, type Page, test } from '@playwright/test';
import { prepararContexto } from './entrar';

/**
 * Cierre por inactividad (ADR-037, WCAG 2.2.1): la web avisa antes de cerrar, deja seguir con un
 * clic y, si nadie responde, cierra la sesión en el servidor y vuelve al inicio con el aviso. La
 * API se simula y el reloj del navegador se adelanta; que la API cierre la sesión a los 30
 * minutos lo prueba su integración (identificacion.integracion.test.ts).
 */

async function simular(pagina: Page) {
  const estado = { viva: true, lecturas: 0, salidas: 0 };
  await pagina.route('**/api/cliente/sesion', (ruta) => {
    estado.lecturas += 1;
    return ruta.fulfill({
      status: 200,
      json: estado.viva
        ? { estado: 'ACCESO', nombre: 'DANIEL CASTRO', huella: 'h-i1', etiqueta: 'i1' }
        : { estado: 'SIN_SESION' },
    });
  });
  await pagina.route('**/api/cliente/salir', (ruta) => {
    estado.salidas += 1;
    estado.viva = false;
    return ruta.fulfill({ status: 204 });
  });
  await pagina.route('**/api/cliente/carrito', (ruta) =>
    ruta.fulfill({
      status: 200,
      json: {
        lineas: [],
        totales: totalesDe([]),
        cotizable: false,
        destino: { tipo: 'registrado', correo: 'c***@ejemplo.co' },
      },
    }),
  );
  return estado;
}

test.beforeEach(({ context }) => prepararContexto(context));

test('avisa antes de cerrar, «Seguir conectado» mantiene la sesión y sin respuesta se cierra', async ({
  page,
}) => {
  await page.clock.install();
  const estado = await simular(page);
  await page.goto('/asesor');
  await expect(page.getByText('¡Hola, DANIEL CASTRO! 👋 Soy Offi')).toBeVisible();
  const campo = page.getByRole('textbox', { name: 'Escriba su mensaje' });
  await campo.fill('Busco una silla para');
  await campo.focus();

  const aviso = page.getByRole('alertdialog', { name: 'Su sesión se cerrará pronto' });
  await page.clock.runFor('25:00');
  await expect(aviso).toBeHidden();

  // A los 26 minutos sin pedidos a la API aparece el aviso, con la hora del cierre.
  await page.clock.runFor('01:30');
  await expect(aviso).toBeVisible();
  await expect(aviso).toContainText(/la sesión se cerrará a las \d{1,2}:\d{2}.* si no la usa\./);
  const seguir = aviso.getByRole('button', { name: 'Seguir conectado' });
  await expect(seguir).toBeFocused();

  // Seguir confirma la sesión con la API, cierra el aviso y el foco vuelve al campo.
  const lecturas = estado.lecturas;
  await seguir.click();
  await expect(aviso).toBeHidden();
  expect(estado.lecturas).toBe(lecturas + 1);
  await expect(campo).toBeFocused();
  await expect(campo).toHaveValue('Busco una silla para');

  // Otra vez sin uso: el aviso vuelve y, sin respuesta, la sesión se cierra en el servidor.
  await page.clock.runFor('26:30');
  await expect(aviso).toBeVisible();
  await page.clock.runFor('02:00');
  await expect.poll(() => estado.salidas).toBe(1);
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByText('Su sesión terminó. Identifíquese de nuevo para seguir.'),
  ).toBeVisible();
});

test('Escape en el aviso también sigue conectado', async ({ page }) => {
  await page.clock.install();
  const estado = await simular(page);
  await page.goto('/asesor');
  await expect(page.getByText('¡Hola, DANIEL CASTRO! 👋 Soy Offi')).toBeVisible();

  const aviso = page.getByRole('alertdialog', { name: 'Su sesión se cerrará pronto' });
  await page.clock.runFor('26:30');
  await expect(aviso).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(aviso).toBeHidden();
  expect(estado.salidas).toBe(0);
});
