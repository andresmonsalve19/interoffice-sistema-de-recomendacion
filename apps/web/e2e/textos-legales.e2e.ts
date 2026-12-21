import { totalesDe, valoresOriginales } from '@interoffice/shared';
import { expect, type Page, test } from '@playwright/test';
import { prepararContexto } from './entrar';

/**
 * ADR-051: un texto legal que se publica en el panel es el que ve y acepta el cliente. La API se
 * simula con una versión publicada distinta de la original: si la web mostrara la que trae el
 * código, estas pruebas fallan. No gastan intentos ni IA.
 */

const PUBLICADOS = {
  autorizacion: {
    version: '2026-12-22',
    texto: 'Autorizo a Interoffice a tratar mis datos. Texto publicado de prueba e2e.',
  },
  seguimiento: {
    version: '2026-12-22',
    texto: 'Acepto que comercial me escriba. Casilla publicada de prueba e2e.',
  },
  politica: {
    version: '2026-12-22.2',
    texto: '## Sección publicada e2e\n\nRige desde el {vigente_desde}, según la prueba e2e.',
  },
};

async function simularTextos(pagina: Page) {
  await pagina.route('**/api/cliente/textos-legales', (ruta) =>
    ruta.fulfill({ status: 200, json: PUBLICADOS }),
  );
}

test.beforeEach(({ context }) => prepararContexto(context));

test('quien debe aceptar ve y acepta el texto publicado, con su versión', async ({ page }) => {
  await simularTextos(page);
  let pendiente = true;
  await page.route('**/api/cliente/sesion', (ruta) =>
    ruta.fulfill({
      status: 200,
      json: {
        estado: 'ACCESO',
        nombre: 'DANIEL CASTRO',
        huella: 'h-t1',
        etiqueta: 't1',
        autorizacionPendiente: pendiente,
      },
    }),
  );
  await page.route('**/api/cliente/configuracion', (ruta) =>
    ruta.fulfill({
      status: 200,
      json: {
        contacto: {
          asesores: [{ nombre: null, telefono: '313 529 34 49' }],
          correo: 'comercial@interoffice.com.co',
          direccionBodega: 'Calle 77 #73-20, Barranquilla',
          textoWhatsapp: 'Hola.',
        },
        limites: valoresOriginales('clientes'),
        cotizacion: valoresOriginales('cotizacion'),
      },
    }),
  );
  await page.route('**/api/cliente/carrito', (ruta) =>
    ruta.fulfill({
      status: 200,
      json: {
        lineas: [],
        totales: totalesDe([]),
        cotizable: false,
        destino: { tipo: 'registrado', correo: 'c***@e.co' },
        ultimaCotizacion: null,
      },
    }),
  );
  await page.route('**/api/cliente/conversaciones', (ruta) =>
    ruta.fulfill({ status: 200, json: { conversaciones: [] } }),
  );
  let enviado: unknown = null;
  await page.route('**/api/cliente/autorizacion', (ruta) => {
    enviado = ruta.request().postDataJSON();
    pendiente = false;
    return ruta.fulfill({
      status: 200,
      json: { estado: 'ACCESO', nombre: 'DANIEL CASTRO', huella: 'h-t1', etiqueta: 't1' },
    });
  });

  await page.goto('/asesor');
  await expect(
    page.getByRole('heading', { name: /falta su autorización de datos$/i }),
  ).toBeVisible();
  await expect(page.getByText(PUBLICADOS.autorizacion.texto)).toBeVisible();
  await expect(page.getByText(PUBLICADOS.seguimiento.texto)).toBeVisible();
  // El texto original no sale en ninguna parte.
  await expect(page.getByText(/NIT 901\.735\.027-1/)).toHaveCount(0);

  await page.getByLabel('Acepto la autorización de tratamiento de datos personales').check();
  await page.getByLabel('Acepto que el área comercial me contacte (opcional)').check();
  await page.getByRole('button', { name: 'Aceptar y continuar' }).click();
  await expect.poll(() => enviado).not.toBeNull();
  expect(enviado).toEqual({
    autorizaDatos: true,
    versionAutorizacion: '2026-12-22',
    aceptaSeguimiento: true,
    versionSeguimiento: '2026-12-22',
  });
});

test('la página de la política muestra la versión publicada y su fecha', async ({ page }) => {
  await simularTextos(page);
  await page.goto('/politica-de-datos');
  await expect(page.getByRole('heading', { name: 'Sección publicada e2e' })).toBeVisible();
  await expect(page.getByText('Vigente desde el 22 de diciembre de 2026.')).toBeVisible();
  await expect(
    page.getByText('Rige desde el 22 de diciembre de 2026, según la prueba e2e.'),
  ).toBeVisible();
});
