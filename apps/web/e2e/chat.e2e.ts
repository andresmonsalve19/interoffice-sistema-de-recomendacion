import type { TarjetaProducto } from '@interoffice/shared';
import { expect, type Page, type Route, test } from '@playwright/test';
import { aceptarAutorizacionSiPide, entrar as entrarComo, prepararContexto } from './entrar';

/**
 * Tarea 6.2: el chat del asesor en un celular. La identificación es real (lista 1, dato ficticio
 * de context/data/clientes-ficticios.csv); la respuesta del asesor y las tarjetas se simulan para
 * no gastar IA y tener un resultado fijo. Que el precio salga de la lista de la sesión lo prueban
 * las pruebas de integración de la API (tarjetas.integracion.test.ts).
 */

const ID_A = '0190a000-0000-7000-8000-00000000000a';
const ID_B = '0190a000-0000-7000-8000-00000000000b';
const CONVERSACION = '0190a000-0000-7000-8000-0000000000c1';

function tarjeta(id: string, nombre: string, precio: number | null): TarjetaProducto {
  return {
    id,
    tipo: 'producto',
    referencia: nombre,
    nombre,
    codigo: '000-0000-000000',
    categoria: 'SILLAS GERENTES',
    estado: 'DISPONIBLE',
    disponibleDesde: null,
    caracteristicas: ['Apoyo lumbar', 'Brazos ajustables'],
    mecanismo: null,
    brazo: null,
    imagen: null,
    items: [],
    precioSinIva: precio,
  };
}

const TARJETAS = [tarjeta(ID_A, 'SILLA PRUEBA A', 410_000), tarjeta(ID_B, 'SILLA PRUEBA B', null)];

function flujo(trozos: object[]): string {
  return [...trozos.map((t) => `data: ${JSON.stringify(t)}\n\n`), 'data: [DONE]\n\n'].join('');
}

const RESPUESTA = flujo([
  { type: 'start', messageMetadata: { conversacionId: CONVERSACION } },
  { type: 'start-step' },
  {
    type: 'tool-input-available',
    toolCallId: 't1',
    toolName: 'precio_para_cliente',
    input: { ids: [ID_A, ID_B] },
  },
  { type: 'tool-output-available', toolCallId: 't1', output: { ok: true } },
  { type: 'finish-step' },
  { type: 'start-step' },
  { type: 'text-start', id: 'x1' },
  { type: 'text-delta', id: 'x1', delta: 'Le recomiendo **dos opciones**:\n\n- SILLA PRUEBA A\n' },
  { type: 'text-delta', id: 'x1', delta: '- SILLA PRUEBA B' },
  { type: 'text-end', id: 'x1' },
  { type: 'finish-step' },
  { type: 'finish' },
]);

async function simularAsesor(pagina: Page) {
  const enviados: unknown[] = [];
  await pagina.route('**/api/cliente/chat', async (ruta: Route) => {
    enviados.push(ruta.request().postDataJSON());
    await ruta.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream; charset=utf-8' },
      body: RESPUESTA,
    });
  });
  await pagina.route('**/api/cliente/tarjetas', async (ruta: Route) => {
    await ruta.fulfill({ status: 200, json: { tarjetas: TARJETAS } });
  });
  return enviados;
}

/**
 * Entra con un cliente de lista 1 distinto al de identificacion.e2e.ts: la API acepta 5
 * identificaciones por documento y conexión cada hora (docs/03 §15).
 */
async function entrar(pagina: Page) {
  await entrarComo(pagina, { tipo: 'Persona natural', numero: '9990000002' });
}

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test.beforeEach(({ context }) => prepararContexto(context));

test('lista 1: pregunta, ve las tarjetas, compara, pide otra opción y empieza de nuevo', async ({
  page,
}) => {
  const enviados = await simularAsesor(page);

  await entrar(page);
  await expect(page.getByRole('heading', { name: /^Offi.*Tu asesor virtual$/ })).toBeFocused();

  // En pantalla táctil Enter hace un salto de línea; se envía con el botón.
  const campo = page.getByRole('textbox', { name: 'Escriba su mensaje' });
  await campo.fill('Busco una silla para gerencia');
  await expect(page.getByText('Envíe con el botón Enviar.')).toBeVisible();
  const enviar = page.getByRole('button', { name: 'Enviar', exact: true });
  await enviar.click();

  await expect(page.getByText('Busco una silla para gerencia')).toBeVisible();
  await expect(page.getByText('dos opciones')).toBeVisible();
  const productos = page.getByRole('list', { name: 'Productos recomendados' });
  await expect(productos.locator(':scope > li')).toHaveCount(2);
  const a = productos.getByRole('article', { name: 'SILLA PRUEBA A' });
  await expect(a.getByText(/^\$\s410\.000/)).toBeVisible();
  // El IVA se calcula solo en la cotización (6.3).
  await expect(a.getByText(/con IVA/)).toHaveCount(0);
  const b = productos.getByRole('article', { name: 'SILLA PRUEBA B' });
  await expect(b.getByText('Precio a consultar con comercial')).toBeVisible();
  expect(enviados[0]).toEqual({ mensaje: 'Busco una silla para gerencia' });
  // El mismo botón pasa a Enviar otra vez y no pierde el foco.
  await expect(enviar).toBeVisible();

  await page.screenshot({
    path: test.info().outputPath('chat-celular.png'),
    fullPage: true,
  });

  // Lo enfocado con el teclado no queda debajo del composer fijo (WCAG 2.4.11).
  await page.evaluate(() => window.scrollTo(0, 0));
  await b.getByRole('checkbox', { name: /Comparar/ }).focus();
  await page.keyboard.press('Tab');
  const otra = b.getByRole('button', { name: /Ver otra opción/ });
  await expect(otra).toBeFocused();
  const abajoDelBoton = await otra.evaluate((el) => el.getBoundingClientRect().bottom);
  const arribaDelComposer = await campo.evaluate(
    (el) => el.closest('.sticky')?.getBoundingClientRect().top ?? Infinity,
  );
  expect(abajoDelBoton).toBeLessThanOrEqual(arribaDelComposer);

  // Comparar exige 2; quitar uno en el diálogo lo cierra; Escape también.
  await a.getByRole('checkbox', { name: /Comparar/ }).check();
  await expect(page.getByText('Elija al menos 2.')).toBeVisible();
  await b.getByRole('checkbox', { name: /Comparar/ }).check();
  const comparar = page.getByRole('button', { name: 'Comparar', exact: true });
  await comparar.click();
  const dialogo = page.getByRole('dialog', { name: 'Comparar productos' });
  await expect(dialogo.getByRole('columnheader', { name: /SILLA PRUEBA A/ })).toBeVisible();
  await expect(dialogo.getByRole('columnheader', { name: /SILLA PRUEBA B/ })).toBeVisible();
  await dialogo.getByRole('button', { name: /Quitar SILLA PRUEBA A/ }).click();
  await expect(dialogo).toBeHidden();
  await a.getByRole('checkbox', { name: /Comparar/ }).check();
  await comparar.click();
  await expect(dialogo).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialogo).toBeHidden();

  // «Ver otra opción» envía la pregunta con la conversación ya creada.
  await a.getByRole('button', { name: /Ver otra opción/ }).click();
  await expect.poll(() => enviados.length).toBe(2);
  expect(enviados[1]).toEqual({
    conversacionId: CONVERSACION,
    mensaje: 'Muéstreme otra opción parecida a SILLA PRUEBA A (SILLA PRUEBA A).',
  });
  await expect(page.getByRole('heading', { name: 'Respuesta 2 de Offi' })).toBeAttached();

  // Nueva conversación no pide confirmar (la de antes queda guardada, ADR-037), limpia el chat
  // y no manda el id anterior. Lo escrito y no enviado se queda en el campo.
  await campo.fill('Borrador sin enviar');
  await page.getByRole('main').getByRole('button', { name: 'Nueva conversación' }).click();
  await expect(page.getByRole('heading', { name: 'Respuesta 1 de Offi' })).toHaveCount(0);
  await expect(campo).toHaveValue('Borrador sin enviar');
  await expect(page.getByText('Puede empezar con una de estas preguntas:')).toBeVisible();
  await campo.fill('Otra pregunta');
  await enviar.click();
  await expect.poll(() => enviados.length).toBe(3);
  expect(enviados[2]).toEqual({ mensaje: 'Otra pregunta' });

  // Salir con una conversación a la vista también pide confirmar.
  const salirBoton = page.getByRole('button', { name: 'Salir' });
  await salirBoton.click();
  await expect(page.getByRole('group', { name: /queda guardada en Conversaciones/ })).toBeVisible();
  await page.getByRole('button', { name: 'Cancelar' }).click();
  await expect(page).toHaveURL(/\/asesor$/);
  await aceptarAutorizacionSiPide(page);
  // Al cancelar, el foco vuelve al botón que abrió la confirmación (no al <body>).
  await expect(salirBoton).toBeFocused();
  await page.getByRole('button', { name: 'Salir' }).click();
  await page.getByRole('button', { name: 'Sí, salir' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('al salir en una pestaña, la otra vuelve al inicio', async ({ page, context }) => {
  await entrar(page);
  const otra = await context.newPage();
  await otra.goto('/asesor');
  await expect(otra.getByRole('textbox', { name: 'Escriba su mensaje' })).toBeVisible();

  await page.getByRole('button', { name: 'Salir' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(otra).toHaveURL(/\/$/);
});

test('una respuesta que llega después de «Nueva conversación» no aparece', async ({ page }) => {
  let soltar: () => void = () => undefined;
  const espera = new Promise<void>((resolver) => {
    soltar = resolver;
  });
  await page.route('**/api/cliente/chat', async (ruta) => {
    await espera;
    await ruta
      .fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream; charset=utf-8' },
        body: RESPUESTA,
      })
      .catch(() => undefined); // La página ya canceló la solicitud.
  });
  await page.route('**/api/cliente/tarjetas', (ruta) =>
    ruta.fulfill({ status: 200, json: { tarjetas: TARJETAS } }),
  );
  await entrar(page);

  const campo = page.getByRole('textbox', { name: 'Escriba su mensaje' });
  await campo.fill('Busco una silla');
  await page.getByRole('button', { name: 'Enviar', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Detener' })).toBeVisible();
  await page.getByRole('main').getByRole('button', { name: 'Nueva conversación' }).click();
  await expect(page.getByText('Puede empezar con una de estas preguntas:')).toBeVisible();
  soltar();
  // Sin la guarda de generación, la respuesta vieja se pintaría aquí.
  await page.waitForTimeout(500);
  await expect(page.getByText('dos opciones')).toHaveCount(0);
  await expect(page.getByText('Busco una silla', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Productos recomendados' })).toHaveCount(0);
});

test('si el asesor no está disponible, el mensaje vuelve al campo con el aviso', async ({
  page,
}) => {
  await page.route('**/api/cliente/chat', (ruta) =>
    ruta.fulfill({
      status: 503,
      json: { error: 'asesor_no_disponible', mensaje: 'El asesor no está disponible.' },
    }),
  );
  await entrar(page);

  const campo = page.getByRole('textbox', { name: 'Escriba su mensaje' });
  await campo.fill('Hola');
  await page.getByRole('button', { name: 'Enviar', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'no está disponible' })).toBeVisible();
  await expect(campo).toHaveValue('Hola');
  await expect(page.getByRole('link', { name: /^Hablar con un asesor/ }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Salir' }).click();
  await expect(page).toHaveURL(/\/$/);
});
