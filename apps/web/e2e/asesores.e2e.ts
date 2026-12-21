import { totalesDe, valoresOriginales } from '@interoffice/shared';
import { expect, type Page, test } from '@playwright/test';
import { prepararContexto } from './entrar';

/**
 * ADR-051: los asesores comerciales salen con «Hablar con NOMBRE» (WhatsApp) y «Llamar», sin el
 * número; donde Offi escribe el teléfono de un asesor va su enlace; el chat no se mueve solo al
 * escribir ni al abrir «Hablar con un asesor»; y el robot de Offi va junto al título. La sesión y
 * la API se simulan: no gastan intentos ni IA.
 */

const ANA = { nombre: 'Ana Pérez', telefono: '300 123 45 67' };
const SIN_NOMBRE = { nombre: null, telefono: '314 594 89 23' };

/** Un párrafo largo: con varios, la respuesta no cabe en la pantalla. */
const PARRAFO =
  'La silla tiene espaldar en malla, apoyo lumbar y brazos ajustables, y sirve para jornadas largas de oficina.';

function respuestaChat(texto: string): string {
  return [
    { type: 'start', messageMetadata: { conversacionId: '0190a000-0000-7000-8000-0000000000d1' } },
    { type: 'start-step' },
    { type: 'text-start', id: 'x1' },
    { type: 'text-delta', id: 'x1', delta: texto },
    { type: 'text-end', id: 'x1' },
    { type: 'finish-step' },
    { type: 'finish' },
  ]
    .map((t) => `data: ${JSON.stringify(t)}\n\n`)
    .concat('data: [DONE]\n\n')
    .join('');
}

async function simular(pagina: Page, texto: string) {
  await pagina.route('**/api/cliente/sesion', (ruta) =>
    ruta.fulfill({
      status: 200,
      json: { estado: 'ACCESO', nombre: 'DANIEL CASTRO', huella: 'h-e1', etiqueta: 'e1' },
    }),
  );
  await pagina.route('**/api/cliente/configuracion', (ruta) =>
    ruta.fulfill({
      status: 200,
      json: {
        contacto: {
          asesores: [ANA, SIN_NOMBRE],
          correo: 'comercial@interoffice.com.co',
          direccionBodega: 'Calle 77 #73-20, Barranquilla',
          textoWhatsapp: 'Hola, soy {nombre}.',
        },
        limites: valoresOriginales('clientes'),
        cotizacion: valoresOriginales('cotizacion'),
      },
    }),
  );
  await pagina.route('**/api/cliente/carrito', (ruta) =>
    ruta.fulfill({
      status: 200,
      json: {
        lineas: [],
        totales: totalesDe([]),
        cotizable: false,
        destino: { tipo: 'registrado', correo: 'c***@ejemplo.co' },
        ultimaCotizacion: null,
      },
    }),
  );
  await pagina.route('**/api/cliente/conversaciones', (ruta) =>
    ruta.fulfill({ status: 200, json: { conversaciones: [] } }),
  );
  await pagina.route('**/api/cliente/tarjetas', (ruta) =>
    ruta.fulfill({ status: 200, json: { tarjetas: [] } }),
  );
  await pagina.route('**/api/cliente/chat', (ruta) =>
    ruta.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream; charset=utf-8' },
      body: respuestaChat(texto),
    }),
  );
}

async function preguntar(pagina: Page) {
  await pagina.goto('/asesor');
  await expect(pagina.getByText('¡Hola, DANIEL CASTRO! 👋 Soy Offi')).toBeVisible();
  const campo = pagina.getByRole('textbox', { name: 'Escriba su mensaje' });
  await campo.fill('Necesito una silla');
  await pagina.getByRole('button', { name: 'Enviar', exact: true }).click();
}

test.beforeEach(({ context }) => prepararContexto(context));

test('cada asesor sale con «Hablar con» y «Llamar», sin mostrar su número', async ({ page }) => {
  await simular(page, 'Con gusto.');
  await page.goto('/asesor#contacto');
  await expect(page.getByRole('heading', { name: 'Contacto', level: 2 })).toBeVisible();
  const vista = page.getByRole('main');
  const ana = vista.getByRole('link', { name: 'Hablar con Ana Pérez por WhatsApp' });
  await expect(ana).toBeVisible();
  // En el computador abre WhatsApp Web con ese asesor y el mensaje escrito.
  await expect(ana).toHaveAttribute(
    'href',
    'https://web.whatsapp.com/send?phone=573001234567&text=Hola%2C%20soy%20DANIEL%20CASTRO.',
  );
  await expect(ana).toHaveAttribute('target', '_blank');
  await expect(vista.getByRole('link', { name: 'Llamar a Ana Pérez' })).toHaveAttribute(
    'href',
    'tel:+573001234567',
  );
  // El que aún no tiene nombre dice «Hablar con un asesor».
  await expect(
    vista.getByRole('link', { name: /^Hablar con un asesor por WhatsApp/ }),
  ).toHaveAttribute('href', /phone=573145948923/);
  await expect(vista).not.toContainText('300 123 45 67');
  await expect(vista).not.toContainText('314 594 89 23');
});

test('en celular, «Hablar con» abre la aplicación de WhatsApp', async ({ browser }) => {
  const contexto = await browser.newContext({
    viewport: { width: 390, height: 844 },
    userAgent:
      'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Mobile Safari/537.36',
    hasTouch: true,
    isMobile: true,
  });
  await prepararContexto(contexto);
  const pagina = await contexto.newPage();
  await simular(pagina, 'Con gusto.');
  await pagina.goto('/asesor#contacto');
  await expect(
    pagina.getByRole('link', { name: 'Hablar con Ana Pérez por WhatsApp' }),
  ).toHaveAttribute('href', /^https:\/\/wa\.me\/573001234567\?text=/);
  await contexto.close();
});

test('donde Offi escribe el teléfono de un asesor va su enlace', async ({ page }) => {
  await simular(
    page,
    'Para el pedido, escríbale a **Ana Pérez:** 300 123 45 67 o al 314 594 89 23.',
  );
  await preguntar(page);
  const respuesta = page.getByRole('article').filter({ hasText: 'Para el pedido' });
  await expect(
    respuesta.getByRole('link', { name: 'Hablar con Ana Pérez por WhatsApp' }),
  ).toBeVisible();
  await expect(
    respuesta.getByRole('link', { name: /^Hablar con un asesor por WhatsApp/ }),
  ).toBeVisible();
  await expect(respuesta).not.toContainText('300 123');
  await expect(respuesta).not.toContainText('314 594');
});

test('el chat no se mueve solo: ni al escribir ni al abrir «Hablar con un asesor»', async ({
  page,
}) => {
  await simular(page, Array.from({ length: 14 }, () => PARRAFO).join('\n\n'));
  await preguntar(page);
  await expect(page.getByText(PARRAFO).nth(13)).toBeVisible();
  // Offi siguió la respuesta hasta el final.
  const alFinal = () =>
    page.evaluate(
      () => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2,
    );
  await expect.poll(alFinal).toBe(true);
  // El cliente sube a leer, y la página se queda donde la dejó.
  await page.mouse.wheel(0, -300);
  await expect.poll(alFinal).toBe(false);
  await expect
    .poll(async () => {
      const y = await page.evaluate(() => window.scrollY);
      await page.waitForTimeout(300);
      return y === (await page.evaluate(() => window.scrollY));
    })
    .toBe(true);
  const antes = await page.evaluate(() => window.scrollY);

  const campo = page.getByRole('textbox', { name: 'Escriba su mensaje' });
  await campo.click();
  await page.keyboard.type('Quiero ver otra con brazos fijos', { delay: 15 });
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('y en color negro', { delay: 15 });
  expect(await page.evaluate(() => window.scrollY)).toBe(antes);

  await page.getByRole('button', { name: 'Hablar con un asesor' }).click();
  await expect(
    page.getByRole('region', { name: 'Hablar con una persona del equipo comercial' }),
  ).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(antes);
});

test.describe('en el celular', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('el chat no se mueve solo al escribir', async ({ page }) => {
    await simular(page, Array.from({ length: 14 }, () => PARRAFO).join('\n\n'));
    await preguntar(page);
    await expect(page.getByText(PARRAFO).nth(13)).toBeVisible();
    const alFinal = () =>
      page.evaluate(
        () => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2,
      );
    await expect.poll(alFinal).toBe(true);
    // El cliente sube a leer con el dedo (aquí, el mismo desplazamiento de la página).
    await page.evaluate(() => window.scrollBy(0, -400));
    await expect.poll(alFinal).toBe(false);
    const antes = await page.evaluate(() => window.scrollY);

    const campo = page.getByRole('textbox', { name: 'Escriba su mensaje' });
    await campo.tap();
    await page.keyboard.type('Quiero ver otra con brazos fijos', { delay: 15 });
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('y en color negro', { delay: 15 });
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.scrollY)).toBe(antes);
  });
});

test('el robot de Offi va junto al título, en el computador y en el celular', async ({ page }) => {
  await simular(page, 'Con gusto.');
  await page.goto('/asesor');
  const cabecera = page.locator('header').filter({ has: page.getByRole('heading', { level: 1 }) });
  // El robot: la antena verde arriba de la cabeza (componentes/avatar-offi.tsx).
  const robot = cabecera.locator('svg:has(circle[cx="24"][cy="5"])');
  await expect(robot).toBeVisible();
  // A la izquierda del título y a su misma altura.
  const izquierda = async () => {
    const titulo = await cabecera.getByRole('heading', { level: 1 }).evaluate((h) => {
      const r = h.getBoundingClientRect();
      return { x: r.left, medio: r.top + r.height / 2 };
    });
    const caja = await robot.evaluate((r) => {
      const c = r.getBoundingClientRect();
      return { fin: c.right, medio: c.top + c.height / 2 };
    });
    return caja.fin <= titulo.x + 1 && Math.abs(caja.medio - titulo.medio) < 12;
  };
  await expect.poll(izquierda).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(robot).toBeVisible();
  await expect.poll(izquierda).toBe(true);
});
