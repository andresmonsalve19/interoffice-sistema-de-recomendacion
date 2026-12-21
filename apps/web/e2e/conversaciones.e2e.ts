import { type TarjetaProducto, totalesDe } from '@interoffice/shared';
import { expect, type Page, test } from '@playwright/test';
import { prepararContexto } from './entrar';

/**
 * ADR-037: las vistas del asesor (Offi, Conversaciones y Contacto) y abrir una conversación
 * guardada. La sesión, el asesor y la API de conversaciones se simulan: la identificación real ya
 * la prueban los otros e2e y sumarla aquí pasaría el tope de identificaciones por conexión (10
 * cada 10 min). Que la lista sea solo del cliente y que abrir pase la conversación a la sesión de
 * ahora lo prueba la integración de la API (historial.integracion.test.ts).
 */

const GUARDADA = '0190a000-0000-7000-8000-0000000000c2';
const RESPUESTA_GUARDADA = '0190a000-0000-7000-8000-0000000000a1';
const NUEVA = '0190a000-0000-7000-8000-0000000000c3';
const ID_A = '0190a000-0000-7000-8000-00000000000a';

const TARJETA: TarjetaProducto = {
  id: ID_A,
  tipo: 'producto',
  referencia: 'SILLA PRUEBA A',
  nombre: 'SILLA PRUEBA A',
  codigo: '000-0000-000000',
  categoria: 'SILLAS GERENTES',
  estado: 'DISPONIBLE',
  disponibleDesde: null,
  caracteristicas: ['Apoyo lumbar'],
  mecanismo: null,
  brazo: null,
  imagen: null,
  items: [],
  precioSinIva: 410_000,
};

const RESPUESTA_CHAT = [
  { type: 'start', messageMetadata: { conversacionId: GUARDADA } },
  { type: 'start-step' },
  { type: 'text-start', id: 'x1' },
  { type: 'text-delta', id: 'x1', delta: 'También la hay en negro.' },
  { type: 'text-end', id: 'x1' },
  { type: 'finish-step' },
  { type: 'finish' },
]
  .map((t) => `data: ${JSON.stringify(t)}\n\n`)
  .concat('data: [DONE]\n\n')
  .join('');

async function simular(pagina: Page, { llena = false } = {}) {
  const enviados: unknown[] = [];
  const abiertas: string[] = [];
  let listas = 0;
  await pagina.route('**/api/cliente/sesion', (ruta) =>
    ruta.fulfill({
      status: 200,
      json: { estado: 'ACCESO', nombre: 'DANIEL CASTRO', huella: 'h-e1', etiqueta: 'e1' },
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
  await pagina.route('**/api/cliente/conversaciones', (ruta) => {
    listas += 1;
    return ruta.fulfill({
      status: 200,
      json: {
        conversaciones: [
          {
            id: GUARDADA,
            titulo: 'Sillas para la sala de espera',
            ultimoMensaje: new Date().toISOString(),
            preguntas: 2,
          },
          {
            id: NUEVA,
            titulo: 'Repuestos para una silla gerente',
            ultimoMensaje: '2026-12-01T15:00:00.000Z',
            preguntas: 1,
          },
        ],
      },
    });
  });
  await pagina.route(`**/api/cliente/conversaciones/${GUARDADA}/abrir`, (ruta) => {
    abiertas.push(ruta.request().method());
    return ruta.fulfill({
      status: 200,
      json: {
        id: GUARDADA,
        llena,
        mensajes: [
          { id: 'm1', rol: 'cliente', texto: 'Sillas para la sala de espera' },
          {
            id: RESPUESTA_GUARDADA,
            rol: 'asesor',
            texto: 'Le muestro **una opción**.',
            nota: null,
            interrumpida: false,
            ids: [ID_A],
            voto: 'UP',
          },
        ],
      },
    });
  });
  await pagina.route('**/api/cliente/tarjetas', (ruta) =>
    ruta.fulfill({ status: 200, json: { tarjetas: [TARJETA] } }),
  );
  await pagina.route('**/api/cliente/chat', (ruta) => {
    enviados.push(ruta.request().postDataJSON());
    return ruta.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream; charset=utf-8' },
      body: RESPUESTA_CHAT,
    });
  });
  return { enviados, abiertas, listas: () => listas };
}

const secciones = (pagina: Page) => pagina.getByRole('navigation', { name: 'Secciones' });

test.beforeEach(({ context }) => prepararContexto(context));

test('abre una conversación guardada con sus productos, su voto y la sigue', async ({ page }) => {
  const { enviados, abiertas } = await simular(page);
  await page.goto('/asesor');
  await expect(page.getByText('¡Hola, DANIEL CASTRO! 👋 Soy Offi')).toBeVisible();

  // El enlace del menú cambia la vista con el hash, sin recargar, y lleva el foco al título.
  const historial = secciones(page).getByRole('link', { name: /Conversaciones|Historial/ });
  await historial.click();
  await expect(page).toHaveURL(/#conversaciones$/);
  await expect(historial).toHaveAttribute('aria-current', 'page');
  const titulo = page.getByRole('heading', { name: 'Conversaciones', level: 2 });
  await expect(titulo).toBeFocused();
  await expect(page).toHaveTitle(/^Conversaciones · /);
  await expect(
    page.getByRole('status').filter({ hasText: '2 conversaciones guardadas.' }),
  ).toBeAttached();
  await expect(page.getByRole('textbox', { name: 'Escriba su mensaje' })).toBeHidden();
  const fila = page.getByRole('button', { name: /Sillas para la sala de espera/ });
  await expect(fila).toHaveAccessibleDescription(/^Hoy, .* ?, 2 preguntas$/);
  await expect(
    page.getByRole('button', { name: /Repuestos para una silla gerente/ }),
  ).toHaveAccessibleDescription(/^1 de diciembre ?, 1 pregunta$/);

  await fila.click();
  await expect(page).toHaveURL(/#chat$/);
  expect(abiertas).toEqual(['POST']);
  await expect(page.getByText('Sillas para la sala de espera', { exact: true })).toBeVisible();
  await expect(page.getByText('una opción')).toBeVisible();
  // El precio sale de /tarjetas (la lista de la sesión), no del texto guardado.
  await expect(page.getByText('$ 410.000').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sí, me ayudó' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('textbox', { name: 'Escriba su mensaje' })).toBeFocused();

  // Se sigue la misma conversación: el próximo mensaje lleva su id.
  await page.getByRole('textbox', { name: 'Escriba su mensaje' }).fill('¿Y en negro?');
  await page.getByRole('button', { name: 'Enviar', exact: true }).click();
  await expect(page.getByText('También la hay en negro.')).toBeVisible();
  expect(enviados).toEqual([{ conversacionId: GUARDADA, mensaje: '¿Y en negro?' }]);

  // «Atrás» vuelve a la lista, que marca la que está en pantalla.
  await page.goBack();
  await expect(titulo).toBeVisible();
  await expect(fila).toHaveAccessibleDescription(/, En pantalla$/);
  await expect(fila).toHaveAttribute('aria-current', 'true');

  // Abrir la que está en pantalla vuelve a ella tal como está, sin pedirla otra vez.
  await fila.click();
  await expect(page).toHaveURL(/#chat$/);
  await expect(page.getByText('También la hay en negro.', { exact: true })).toBeVisible();
  expect(abiertas).toEqual(['POST']);
  await page.goBack();
  await expect(titulo).toBeVisible();

  // «Nueva conversación» vuelve al chat vacío y lo de antes queda en la lista. En el computador
  // está solo en el menú lateral, no arriba del chat (context/12 B93).
  await expect(
    page.getByRole('main').getByRole('button', { name: 'Nueva conversación' }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Nueva conversación' }).click();
  await expect(page).toHaveURL(/#chat$/);
  await expect(page.getByText('una opción')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Escriba su mensaje' })).toBeFocused();
});

test('mientras Offi responde no se abre otra conversación', async ({ page }) => {
  const { abiertas } = await simular(page);
  let soltar = () => {};
  const espera = new Promise<void>((r) => {
    soltar = r;
  });
  // La respuesta no termina hasta el final de la prueba.
  await page.route('**/api/cliente/chat', async (ruta) => {
    await espera;
    await ruta.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream; charset=utf-8' },
      body: RESPUESTA_CHAT,
    });
  });
  await page.goto('/asesor');
  await page.getByRole('textbox', { name: 'Escriba su mensaje' }).fill('Busco una silla');
  await page.getByRole('button', { name: 'Enviar', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Detener' })).toBeVisible();

  await secciones(page)
    .getByRole('link', { name: /Conversaciones|Historial/ })
    .click();
  await page.getByRole('button', { name: /Repuestos para una silla gerente/ }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Offi todavía está respondiendo' }),
  ).toBeVisible();
  await expect(page).toHaveURL(/#conversaciones$/);
  expect(abiertas).toEqual([]);
  soltar();
});

test('una conversación llena se lee, pero no se sigue', async ({ page }) => {
  await simular(page, { llena: true });
  await page.goto('/asesor#conversaciones');
  await page.getByRole('button', { name: /Sillas para la sala de espera/ }).click();
  await expect(page.getByText('una opción')).toBeVisible();
  await expect(
    page.getByText(
      'Esta conversación llegó a su límite de mensajes. Para seguir, empiece una nueva.',
    ),
  ).toBeVisible();
});

test('«Contacto» tiene su vista con los asesores, el correo y el horario', async ({ page }) => {
  await simular(page);
  await page.goto('/asesor');
  await expect(page.getByText('¡Hola, DANIEL CASTRO! 👋 Soy Offi')).toBeVisible();
  await page.getByRole('textbox', { name: 'Escriba su mensaje' }).fill('Borrador sin enviar');

  await secciones(page).getByRole('link', { name: 'Contacto' }).click();
  await expect(page).toHaveURL(/#contacto$/);
  await expect(page.getByRole('heading', { name: 'Contacto', level: 2 })).toBeFocused();
  // Sin nombre todavía: «Hablar con un asesor», sin el número (ADR-051).
  await expect(page.getByRole('link', { name: 'Llamar a un asesor (1 de 2)' })).toHaveAttribute(
    'href',
    'tel:+573135293449',
  );
  await expect(
    page.getByRole('link', { name: /^Hablar con un asesor \(2 de 2\) por WhatsApp/ }),
  ).toHaveAttribute(
    'href',
    /^https:\/\/web\.whatsapp\.com\/send\?phone=573145948923&text=Hola%2C%20soy%20DANIEL%20CASTRO\./,
  );
  await expect(page.getByRole('link', { name: 'comercial@interoffice.com.co' })).toBeVisible();
  await expect(
    page.getByText('Lunes a jueves 7:30 a. m.–12:00 m. y 1:00–5:30 p. m.'),
  ).toBeVisible();
  await expect(page.getByText('Calle 77 #73-20, Barranquilla')).toBeVisible();

  // Volver a Offi deja el chat como estaba, con lo escrito.
  await secciones(page).getByRole('link', { name: 'Offi' }).click();
  await expect(page.getByRole('textbox', { name: 'Escriba su mensaje' })).toHaveValue(
    'Borrador sin enviar',
  );
});

test.describe('en un celular', () => {
  test.use({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });

  test('la barra de abajo lleva a las vistas y cabe sin barra horizontal', async ({ page }) => {
    await simular(page);
    await page.goto('/asesor');
    await expect(page.getByText('¡Hola, DANIEL CASTRO! 👋 Soy Offi')).toBeVisible();
    const barra = secciones(page);
    for (const nombre of ['Offi', 'Historial', 'Contacto']) {
      await expect(barra.getByRole('link', { name: nombre })).toBeVisible();
    }
    await expect(barra.getByRole('button', { name: 'Cotización' })).toBeVisible();
    await expect(barra.getByRole('button', { name: 'Salir' })).toBeVisible();

    await barra.getByRole('link', { name: 'Historial' }).click();
    await expect(page.getByRole('heading', { name: 'Conversaciones', level: 2 })).toBeFocused();
    // La barra sigue abajo en las otras vistas.
    await expect(secciones(page).getByRole('link', { name: 'Contacto' })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('conversaciones-celular.png') });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    await page.getByRole('button', { name: /Sillas para la sala de espera/ }).click();
    await expect(page.getByText('$ 410.000').first()).toBeVisible();

    await secciones(page).getByRole('link', { name: 'Contacto' }).click();
    await expect(page.getByRole('heading', { name: 'Contacto', level: 2 })).toBeFocused();
    await page.screenshot({ path: test.info().outputPath('contacto-celular.png') });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });
});
