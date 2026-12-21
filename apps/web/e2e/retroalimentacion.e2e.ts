import { type CarritoCliente, totalesDe } from '@interoffice/shared';
import { expect, type Page, test } from '@playwright/test';
import { aceptarAutorizacionSiPide, prepararContexto } from './entrar';

/**
 * Tarea 6.4: calificar una respuesta (👍/👎 con comentario) y «Hablar con un asesor». La sesión,
 * el asesor y la calificación se simulan: la identificación real ya la prueban los otros e2e, y
 * sumarla aquí pasaría el tope de identificaciones por conexión (10 cada 10 min). Que el voto
 * quede uno por respuesta y solo para la sesión dueña lo prueba la integración de la API
 * (chat.integracion.test.ts).
 */

const CONVERSACION = '0190a000-0000-7000-8000-0000000000e1';
const MENSAJE = '0190a000-0000-7000-8000-0000000000f1';

const RESPUESTA = [
  { type: 'start', messageMetadata: { conversacionId: CONVERSACION, mensajeId: MENSAJE } },
  { type: 'start-step' },
  { type: 'text-start', id: 'x1' },
  { type: 'text-delta', id: 'x1', delta: '¿Para cuántas horas al día necesita la silla?' },
  { type: 'text-end', id: 'x1' },
  { type: 'finish-step' },
  { type: 'finish' },
]
  .map((t) => `data: ${JSON.stringify(t)}\n\n`)
  .concat('data: [DONE]\n\n')
  .join('');

const CARRITO: CarritoCliente = {
  lineas: [],
  totales: totalesDe([]),
  cotizable: false,
  destino: { tipo: 'registrado', correo: 'c***@ejemplo.co' },
  ultimaCotizacion: null,
};

/** `sesionDespues`: tras un 401, si ya hay otra sesión (alguien se identificó en otra pestaña). */
type Respuesta = { status: number; json?: unknown; sesionDespues?: boolean };

async function simular(pagina: Page, respuestas: Respuesta[] = []) {
  const votos: unknown[] = [];
  let conSesion = true;
  // La etiqueta del cliente de la sesión: el borrador solo vuelve a la misma (docs/03 §32).
  let etiqueta = 'e1';
  await pagina.route('**/api/cliente/sesion', (ruta) =>
    ruta.fulfill({
      status: 200,
      json: conSesion
        ? { estado: 'ACCESO', nombre: 'DANIEL CASTRO', huella: `h-${etiqueta}`, etiqueta }
        : { estado: 'SIN_SESION' },
    }),
  );
  let chatSinSesion = false;
  await pagina.route('**/api/cliente/chat', (ruta) =>
    chatSinSesion
      ? ruta.fulfill({ status: 401, json: { error: 'sin_sesion', mensaje: 'Identifíquese.' } })
      : ruta.fulfill({
          status: 200,
          headers: { 'content-type': 'text/event-stream; charset=utf-8' },
          body: RESPUESTA,
        }),
  );
  await pagina.route('**/api/cliente/salir', (ruta) => {
    conSesion = false;
    return ruta.fulfill({ status: 204 });
  });
  await pagina.route('**/api/cliente/carrito', (ruta) =>
    ruta.fulfill({ status: 200, json: CARRITO }),
  );
  await pagina.route('**/api/cliente/retroalimentacion', async (ruta) => {
    votos.push(ruta.request().postDataJSON());
    const { sesionDespues = false, ...siguiente } = respuestas.shift() ?? { status: 204 };
    if (siguiente.status === 401) conSesion = sesionDespues;
    await ruta.fulfill(siguiente);
  });
  return {
    votos,
    conSesion: (valor: boolean) => (conSesion = valor),
    /** Se identifica otro cliente (otra persona en el mismo equipo). */
    comoOtroCliente: () => {
      conSesion = true;
      etiqueta = 'e2';
    },
    /** La sesión vence justo al enviar: el chat responde 401 antes de empezar. */
    vencerAlEnviar: () => {
      conSesion = false;
      chatSinSesion = true;
    },
  };
}

async function entrarYPreguntar(pagina: Page) {
  await pagina.goto('/asesor');
  await expect(pagina.getByText('¡Hola, DANIEL CASTRO! 👋 Soy Offi')).toBeVisible();
  await pagina.getByRole('textbox', { name: 'Escriba su mensaje' }).fill('Busco una silla');
  await pagina.getByRole('button', { name: 'Enviar', exact: true }).click();
  return pagina.getByRole('group', { name: '¿Le fue útil la respuesta 1?' });
}

test.beforeEach(({ context }) => prepararContexto(context));

test('califica con 👎 y un comentario, y cambia el voto a 👍', async ({ page }) => {
  const { votos } = await simular(page, [
    { status: 204 },
    {
      status: 429,
      json: { error: 'demasiados_intentos', mensaje: 'Demasiados intentos. Espere un poco.' },
    },
  ]);
  const grupo = await entrarYPreguntar(page);
  const si = grupo.getByRole('button', { name: 'Sí, me ayudó', exact: true });
  const no = grupo.getByRole('button', { name: 'No del todo', exact: true });
  await expect(si).toHaveAttribute('aria-pressed', 'false');

  await no.click();
  await expect(no).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.getByRole('status').filter({ hasText: 'cuéntenos qué esperaba' }),
  ).toBeVisible();

  const campo = page.getByRole('textbox', {
    name: '¿Qué esperaba que le respondiera?',
    exact: true,
  });
  await expect(campo).toHaveAttribute('maxlength', '500');
  await expect(campo).toHaveAccessibleDescription(/Opcional: su voto ya quedó guardado/);
  const enviar = page.getByRole('button', { name: 'Enviar comentario' });
  // Vacío no se manda: se explica por qué, el error queda atado al campo y el foco va a él.
  await enviar.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Escriba qué esperaba' })).toBeVisible();
  await expect(campo).toBeFocused();
  await expect(campo).toHaveAttribute('aria-invalid', 'true');
  await expect(campo).toHaveAccessibleDescription(/Escriba qué esperaba/);
  expect(votos).toHaveLength(1);

  // El tope de la API se muestra y el comentario sigue escrito para reintentar.
  await campo.fill('  Quería ver sillas con cabecero.  ');
  await enviar.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Demasiados intentos' })).toBeVisible();
  await expect(campo).toHaveValue('  Quería ver sillas con cabecero.  ');
  // El agradecimiento no se queda junto al error.
  await expect(page.getByRole('status').filter({ hasText: 'Gracias' })).toHaveCount(0);

  await enviar.click();
  // El formulario desaparece y el foco pasa al agradecimiento, no al <body>.
  await expect(
    page.getByRole('status').filter({ hasText: 'recibimos su comentario' }),
  ).toBeFocused();
  await expect(campo).toHaveCount(0);

  await si.click();
  await expect(si).toHaveAttribute('aria-pressed', 'true');
  await expect(no).toHaveAttribute('aria-pressed', 'false');
  // Volver a pulsar el marcado no manda nada y lo explica.
  await si.click();
  await expect(page.getByRole('status').filter({ hasText: 'Ya calificó' })).toBeVisible();

  const base = { conversacionId: CONVERSACION, mensajeId: MENSAJE };
  expect(votos).toEqual([
    { ...base, valor: 'DOWN' },
    { ...base, valor: 'DOWN', comentario: 'Quería ver sillas con cabecero.' },
    { ...base, valor: 'DOWN', comentario: 'Quería ver sillas con cabecero.' },
    { ...base, valor: 'UP' },
  ]);
});

test('sin sesión al calificar vuelve al inicio con un aviso y conserva lo escrito', async ({
  page,
}) => {
  const { conSesion } = await simular(page, [
    { status: 401, json: { error: 'sin_sesion', mensaje: 'Identifíquese de nuevo.' } },
  ]);
  const grupo = await entrarYPreguntar(page);
  await page.getByRole('textbox', { name: 'Escriba su mensaje' }).fill('Y de color negro');
  await grupo.getByRole('button', { name: 'Sí, me ayudó', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  // WCAG 2.2.1: se dice por qué volvió al inicio.
  await expect(
    page.getByText('Su sesión terminó. Identifíquese de nuevo para seguir.'),
  ).toBeVisible();

  // Al entrar de nuevo, lo escrito sigue en el campo (WCAG 3.3.7) y el aviso no se repite.
  conSesion(true);
  await page.goto('/asesor');
  const campo = page.getByRole('textbox', { name: 'Escriba su mensaje' });
  await expect(campo).toHaveValue('Y de color negro');
  // Se dice que volvió, con un botón para borrarlo antes de enviarlo sin verlo.
  await expect(campo).toHaveAccessibleDescription(/Recuperamos lo que estaba escribiendo/);
  await page.getByRole('button', { name: 'Borrarlo' }).click();
  await expect(campo).toHaveValue('');
  await expect(campo).toBeFocused();
  await expect(page.getByText('Recuperamos lo que estaba escribiendo.')).toHaveCount(0);
  conSesion(false);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Le damos la bienvenida' })).toBeVisible();
  await expect(page.getByText('Su sesión terminó.', { exact: false })).toHaveCount(0);
});

test('si la sesión vence al enviar, el mensaje vuelve al campo al entrar de nuevo', async ({
  page,
}) => {
  const { conSesion, vencerAlEnviar } = await simular(page);
  await page.goto('/asesor');
  await expect(page.getByText('¡Hola, DANIEL CASTRO! 👋 Soy Offi')).toBeVisible();
  vencerAlEnviar();
  await page.getByRole('textbox', { name: 'Escriba su mensaje' }).fill('Busco sillas de visita');
  await page.getByRole('button', { name: 'Enviar', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText('Su sesión terminó.', { exact: false })).toBeVisible();

  conSesion(true);
  await page.goto('/asesor');
  await expect(page.getByRole('textbox', { name: 'Escriba su mensaje' })).toHaveValue(
    'Busco sillas de visita',
  );
});

test('lo que escribió un cliente no pasa a otro que se identifique en la misma pestaña', async ({
  page,
}) => {
  const { comoOtroCliente, vencerAlEnviar } = await simular(page);
  await page.goto('/asesor');
  await expect(page.getByText('¡Hola, DANIEL CASTRO! 👋 Soy Offi')).toBeVisible();
  vencerAlEnviar();
  await page.getByRole('textbox', { name: 'Escriba su mensaje' }).fill('Mi celular es 3001234567');
  await page.getByRole('button', { name: 'Enviar', exact: true }).click();
  await expect(page.getByText('Su sesión terminó.', { exact: false })).toBeVisible();

  comoOtroCliente();
  await page.goto('/asesor');
  await expect(page.getByText('¡Hola, DANIEL CASTRO! 👋 Soy Offi')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Escriba su mensaje' })).toHaveValue('');
  expect(await page.evaluate(() => sessionStorage.getItem('interoffice.borrador'))).toBeNull();
});

test('salir en otra pestaña no deja aviso ni borrador en esta', async ({ context, page }) => {
  const primera = await simular(page);
  await entrarYPreguntar(page);
  await page.getByRole('textbox', { name: 'Escriba su mensaje' }).fill('Texto sin enviar');

  const otra = await context.newPage();
  await simular(otra);
  await otra.goto('/asesor');
  await expect(otra.getByText('¡Hola, DANIEL CASTRO! 👋 Soy Offi')).toBeVisible();
  primera.conSesion(false);
  await otra.getByRole('button', { name: 'Salir' }).click();
  await expect(otra).toHaveURL(/\/$/);

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: 'Le damos la bienvenida' })).toBeVisible();
  await expect(page.getByText('Su sesión terminó.', { exact: false })).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem('interoffice.borrador'))).toBeNull();
});

test('al salir a propósito no queda aviso ni borrador', async ({ page }) => {
  const { conSesion } = await simular(page);
  await entrarYPreguntar(page);
  await page.getByRole('textbox', { name: 'Escriba su mensaje' }).fill('Mi celular es 3001234567');
  await page.getByRole('button', { name: 'Salir' }).click();
  await page.getByRole('button', { name: 'Sí, salir' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: 'Le damos la bienvenida' })).toBeVisible();
  await expect(page.getByText('Su sesión terminó.', { exact: false })).toHaveCount(0);

  conSesion(true);
  await page.goto('/asesor');
  await expect(page.getByText('¡Hola, DANIEL CASTRO! 👋 Soy Offi')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Escriba su mensaje' })).toHaveValue('');
});

test('al llegar al inicio con la sesión de otra persona, no se le pasa el borrador', async ({
  page,
}) => {
  // La sesión cae y, antes de volver al inicio, alguien más se identificó en otra pestaña.
  await simular(page, [
    {
      status: 401,
      json: { error: 'sin_sesion', mensaje: 'Identifíquese de nuevo.' },
      sesionDespues: true,
    },
  ]);
  const grupo = await entrarYPreguntar(page);
  const campo = page.getByRole('textbox', { name: 'Escriba su mensaje' });
  await campo.fill('Texto de la persona A');
  await grupo.getByRole('button', { name: 'Sí, me ayudó', exact: true }).click();
  // Vuelve al inicio, que lo pasa al asesor con la otra sesión: el campo llega vacío.
  await expect(campo).toHaveValue('');
  await expect(page).toHaveURL(/\/asesor$/);
  await aceptarAutorizacionSiPide(page);
  await expect(page.getByText('Su sesión terminó.', { exact: false })).toHaveCount(0);
});

test('«Hablar con un asesor» muestra los asesores y el correo de comercial', async ({ page }) => {
  await simular(page);
  await entrarYPreguntar(page);
  // Como en el diseño (AsesorChat): una tarjeta en «Mi cotización», sin ventana modal y sin
  // mover el chat. «Contacto» del menú tiene su propia vista (ADR-037).
  const boton = page.getByRole('button', { name: 'Hablar con un asesor' });
  const antes = await page.evaluate(() => window.scrollY);
  await boton.click();
  await expect(boton).toHaveAttribute('aria-expanded', 'true');
  const tarjeta = page.getByRole('region', { name: 'Hablar con una persona del equipo comercial' });
  await expect(tarjeta).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(antes);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(tarjeta.locator('a[href^="tel:"]').first()).toHaveText('Llamar');
  // El número no se muestra (ADR-051).
  await expect(tarjeta).not.toContainText('313 529 34 49');
  await expect(tarjeta.locator('a[href^="mailto:"]').first()).toBeVisible();
  // En el computador, WhatsApp Web con el mensaje escrito (ADR-050).
  const whatsapp = tarjeta.locator('a[href^="https://web.whatsapp.com/send?phone=57"]').first();
  await expect(whatsapp).toBeVisible();
  expect(new URL((await whatsapp.getAttribute('href')) ?? '').searchParams.get('text')).toBe(
    'Hola, soy DANIEL CASTRO. Vengo del asesor virtual de Interoffice y necesito hablar con un asesor.',
  );
  await boton.click();
  await expect(tarjeta).toBeHidden();
});

/** Simula «Contactar asesor»: guarda lo que manda la web y responde lo que se le diga. */
async function simularSolicitud(pagina: Page, respuestas: { status: number; json: unknown }[]) {
  const solicitudes: unknown[] = [];
  await pagina.route('**/api/cliente/solicitud-asesor', async (ruta) => {
    solicitudes.push(ruta.request().postDataJSON());
    await ruta.fulfill(respuestas.shift() ?? { status: 500, json: {} });
  });
  return solicitudes;
}

const ENVIADA = { status: 201, json: { correo: 'c***@ejemplo.co', cotizacion: 123 } };

test('«Contactar asesor» envía la solicitud con un comentario opcional', async ({ page }) => {
  await simular(page);
  const solicitudes = await simularSolicitud(page, [
    {
      status: 429,
      json: { error: 'demasiados_intentos', mensaje: 'Ya enviamos su solicitud a un asesor.' },
    },
    ENVIADA,
  ]);
  await entrarYPreguntar(page);
  // Sin productos en la cotización, el chat no lo ofrece: solo el panel.
  await expect(page.getByRole('button', { name: 'Contactar asesor' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Hablar con un asesor' }).click();
  const boton = page.getByRole('button', { name: 'Contactar asesor' });
  await boton.click();
  const campo = page.getByRole('textbox', { name: '¿Para qué necesita un asesor? (opcional)' });
  await expect(campo).toBeFocused();
  await expect(campo).toHaveAccessibleDescription(/escriba su teléfono y a qué hora/);
  // Escape lo cierra y el foco vuelve al botón.
  await page.keyboard.press('Escape');
  await expect(boton).toBeFocused();
  await boton.click();

  await campo.fill('  Necesito 40 sillas. Llámenme en la tarde.  ');
  const enviar = page.getByRole('button', { name: 'Enviar solicitud' });
  await enviar.click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Ya enviamos su solicitud' }),
  ).toBeVisible();
  // El error no borra lo escrito.
  await expect(campo).toHaveValue(/40 sillas/);
  await enviar.click();
  const resultado = page.getByRole('group', { name: 'Solicitud enviada' });
  await expect(resultado).toBeFocused();
  await expect(resultado).toContainText('c***@ejemplo.co');
  await expect(resultado).toContainText('N.º 000123');
  expect(solicitudes.at(-1)).toEqual({ comentario: 'Necesito 40 sillas. Llámenme en la tarde.' });
});

test('con productos en la cotización, el chat ofrece el asesor debajo de la respuesta', async ({
  page,
}) => {
  await simular(page);
  const linea = {
    id: '0190a000-0000-7000-8000-0000000000a1',
    tipo: 'producto' as const,
    referencia: 'SILLA PRUEBA A',
    nombre: 'SILLA PRUEBA A',
    codigo: null,
    cantidad: 2,
    precioSinIva: 410_000,
    sujetaAConfirmacion: false,
    motivo: null,
    imagen: null,
  };
  const carrito: CarritoCliente = {
    ...CARRITO,
    lineas: [linea],
    totales: totalesDe([linea]),
    cotizable: true,
    ultimaCotizacion: 123,
  };
  await page.route('**/api/cliente/carrito', (ruta) =>
    ruta.fulfill({ status: 200, json: carrito }),
  );
  const solicitudes = await simularSolicitud(page, [ENVIADA]);
  await entrarYPreguntar(page);
  const respuesta = page.getByRole('article').filter({ hasText: 'Respuesta 1 de Offi' });
  await respuesta.getByRole('button', { name: 'Contactar asesor' }).click();
  await respuesta.getByRole('button', { name: 'Enviar solicitud' }).click();
  await expect(respuesta.getByRole('group', { name: 'Solicitud enviada' })).toBeVisible();
  // Sin comentario no se manda el campo.
  expect(solicitudes).toEqual([{}]);

  // En la vista «Contacto», el mensaje de WhatsApp lleva la cotización.
  await page.goto('/asesor#contacto');
  await expect(page.getByRole('button', { name: 'Contactar asesor' })).toBeVisible();
  const enlace = page.locator('a[href^="https://web.whatsapp.com"]').first();
  await expect(enlace).toHaveAttribute('href', /000123/);
});
