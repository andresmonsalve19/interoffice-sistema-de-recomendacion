import {
  type CarritoCliente,
  type LineaCarritoCliente,
  type TarjetaProducto,
  totalesDe,
} from '@interoffice/shared';
import { expect, type Page, type Route, test } from '@playwright/test';

/**
 * Tarea 6.3: el carrito y la cotización en la web. La identificación es real (lista 1, dato
 * ficticio de context/data/clientes-ficticios.csv). El asesor, las tarjetas y el carrito se
 * simulan para tener un resultado fijo y no gastar IA ni correos. Que los precios del carrito, los
 * totales y el PDF salgan de la BD con la lista de la sesión lo prueban las pruebas de integración
 * de la API (cotizaciones.integracion.test.ts) y del worker.
 */

const ID_A = '0190a000-0000-7000-8000-0000000000a1';
const ID_B = '0190a000-0000-7000-8000-0000000000b1';
const ID_C = '0190a000-0000-7000-8000-0000000000c3';
const COTIZACION = '0190a000-0000-7000-8000-0000000000d1';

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
    caracteristicas: ['Apoyo lumbar'],
    mecanismo: null,
    brazo: null,
    imagen: null,
    items: [],
    precioSinIva: precio,
  };
}

const TARJETAS = [tarjeta(ID_A, 'SILLA PRUEBA A', 410_000), tarjeta(ID_B, 'SILLA PRUEBA B', null)];

const RESPUESTA = [
  { type: 'start', messageMetadata: { conversacionId: '0190a000-0000-7000-8000-0000000000e1' } },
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
  { type: 'text-delta', id: 'x1', delta: 'Le recomiendo la SILLA PRUEBA A.' },
  { type: 'text-end', id: 'x1' },
  { type: 'finish-step' },
  { type: 'finish' },
]
  .map((t) => `data: ${JSON.stringify(t)}\n\n`)
  .concat('data: [DONE]\n\n')
  .join('');

/** Un carrito en memoria que responde como la API (el precio lo pone la «BD» simulada). */
function carritoSimulado() {
  const catalogo: Record<string, Omit<LineaCarritoCliente, 'cantidad'>> = {
    [ID_A]: {
      id: ID_A,
      tipo: 'producto',
      referencia: 'SILLA PRUEBA A',
      nombre: 'SILLA PRUEBA A',
      codigo: '000-0000-000000',
      precioSinIva: 410_000,
      sujetaAConfirmacion: false,
      motivo: null,
    },
    // Agotada después de que el asesor la agregó: bloquea el envío hasta quitarla.
    [ID_C]: {
      id: ID_C,
      tipo: 'producto',
      referencia: 'SILLA PRUEBA C',
      nombre: 'SILLA PRUEBA C',
      codigo: '000-0000-000001',
      precioSinIva: 200_000,
      sujetaAConfirmacion: true,
      motivo: 'AGOTADO',
    },
  };
  const cantidades = new Map<string, number>();
  const estado = (): CarritoCliente => {
    const lineas = [...cantidades].map(([id, cantidad]) => ({ ...catalogo[id]!, cantidad }));
    const conPrecio = lineas.flatMap((l) =>
      l.precioSinIva === null ? [] : [{ precioSinIva: l.precioSinIva, cantidad: l.cantidad }],
    );
    return {
      lineas,
      totales: totalesDe(conPrecio),
      cotizable:
        lineas.length > 0 && lineas.every((l) => l.precioSinIva !== null && l.motivo !== 'AGOTADO'),
      destino: { tipo: 'escribir' },
    };
  };
  return { cantidades, estado };
}

async function simular(pagina: Page) {
  const carrito = carritoSimulado();
  const cotizaciones: unknown[] = [];
  // La primera descarga choca con el tope de la API: el error se ve, no se guarda como archivo.
  let descargas = 0;
  await pagina.route(`**/api/cliente/cotizaciones/${COTIZACION}/pdf`, async (ruta) => {
    descargas += 1;
    if (descargas === 1) {
      await ruta.fulfill({
        status: 429,
        json: { error: 'demasiados_intentos', mensaje: 'Demasiadas descargas. Espere un poco.' },
      });
      return;
    }
    await ruta.fulfill({
      status: 200,
      headers: { 'content-type': 'application/pdf' },
      body: '%PDF-1.4\n%%EOF\n',
    });
  });
  await pagina.route('**/api/cliente/chat', async (ruta: Route) => {
    // El asesor (la herramienta del cotizador) agrega la silla C al carrito durante el turno.
    carrito.cantidades.set(ID_C, 1);
    await ruta.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream; charset=utf-8' },
      body: RESPUESTA,
    });
  });
  await pagina.route('**/api/cliente/tarjetas', (ruta) =>
    ruta.fulfill({ status: 200, json: { tarjetas: TARJETAS } }),
  );
  await pagina.route('**/api/cliente/carrito', async (ruta) => {
    if (ruta.request().method() === 'PUT') {
      const { productoId, cantidad } = ruta.request().postDataJSON() as {
        productoId: string;
        cantidad: number;
      };
      if (cantidad === 0) carrito.cantidades.delete(productoId);
      else carrito.cantidades.set(productoId, cantidad);
    }
    await ruta.fulfill({ status: 200, json: carrito.estado() });
  });
  await pagina.route('**/api/cliente/cotizaciones', async (ruta) => {
    const cuerpo = ruta.request().postDataJSON() as { correo?: string };
    cotizaciones.push(cuerpo);
    if (cuerpo.correo === 'otro@ejemplo') {
      await ruta.fulfill({
        status: 400,
        json: {
          error: 'correo_no_permitido',
          mensaje: 'Revise el correo.',
          detalles: [{ campo: 'correo', mensaje: 'Revise el correo.' }],
        },
      });
      return;
    }
    await ruta.fulfill({
      status: 201,
      json: {
        id: COTIZACION,
        numero: 42,
        correo: 'p*****@example.com',
        totales: carrito.estado().totales,
        correoEnCamino: true,
        sinCorreo: null,
      },
    });
  });
  return { cotizaciones };
}

async function entrar(pagina: Page) {
  await pagina.goto('/');
  await pagina.getByLabel('Tipo de documento').selectOption('CC');
  await pagina.getByRole('textbox', { name: 'Número de documento' }).fill('9990000003');
  await expect(pagina.getByText('Verificación lista.')).toBeVisible();
  await pagina.getByRole('button', { name: 'Continuar' }).click();
  await expect(pagina).toHaveURL(/\/asesor$/);
}

test.beforeEach(async ({ context }) => {
  await context.clearCookies();
});

test('lista 1: agrega desde la tarjeta, ajusta, quita lo agotado y envía la cotización', async ({
  page,
}) => {
  const { cotizaciones } = await simular(page);
  await entrar(page);

  // En el escritorio «Mi cotización» está siempre a la derecha (diseño aprobado, AsesorChat).
  const dialogo = page.getByRole('complementary', { name: 'Mi cotización' });
  await expect(dialogo).toBeVisible();

  await page.getByRole('textbox', { name: 'Escriba su mensaje' }).fill('Busco una silla');
  await page.getByRole('button', { name: 'Enviar', exact: true }).click();
  const productos = page.getByRole('list', { name: 'Productos recomendados' });
  const a = productos.getByRole('article', { name: 'SILLA PRUEBA A' });
  const b = productos.getByRole('article', { name: 'SILLA PRUEBA B' });
  // Sin precio en su lista: no se agrega en línea.
  await expect(b.getByRole('button', { name: /Agregar/ })).toHaveCount(0);

  // Después del turno, la web vuelve a leer el carrito: el asesor agregó la silla C.
  const lineaC = dialogo.getByRole('article', { name: /SILLA PRUEBA C/ });
  await expect(lineaC).toBeVisible();
  await a.getByRole('button', { name: 'Agregar a la cotización SILLA PRUEBA A' }).click();
  await expect(a.getByText('1 en la cotización')).toBeVisible();
  const otra = a.getByRole('button', { name: 'Agregar otra unidad de SILLA PRUEBA A' });
  await expect(otra).toHaveAccessibleDescription('1 en la cotización');

  const lineaA = dialogo.getByRole('article', { name: 'SILLA PRUEBA A' });
  const cantidadA = lineaA.getByRole('textbox', { name: 'Cantidad de SILLA PRUEBA A' });
  await lineaA.getByRole('button', { name: 'Agregar una unidad de SILLA PRUEBA A' }).click();
  await expect(cantidadA).toHaveValue('2');
  await lineaA.getByRole('button', { name: 'Restar una unidad de SILLA PRUEBA A' }).click();
  await expect(cantidadA).toHaveValue('1');
  await lineaA.getByRole('button', { name: 'Agregar una unidad de SILLA PRUEBA A' }).click();
  await expect(cantidadA).toHaveValue('2');
  await expect(lineaC.getByText(/Agotado/)).toBeVisible();

  // Con la agotada no se envía: el botón explica por qué.
  const enviar = dialogo.getByRole('button', { name: 'Enviar cotización' });
  await expect(enviar).toHaveAttribute('aria-disabled', 'true');
  await expect(dialogo.getByText('Para enviar la cotización, quite SILLA PRUEBA C.')).toBeVisible();
  // Enviar lleva el foco al «Quitar» que falta (el botón no está deshabilitado, solo marcado).
  await enviar.click({ force: true });
  const quitarC = lineaC.getByRole('button', { name: 'Quitar SILLA PRUEBA C' });
  await expect(quitarC).toBeFocused();
  // El motivo se lee con el botón, sin depender de una región viva.
  await expect(quitarC).toHaveAccessibleDescription(/Agotado/);
  await quitarC.click();
  await expect(lineaC).toHaveCount(0);
  await expect(enviar).not.toHaveAttribute('aria-disabled');
  // El foco pasa al «Quitar» de la línea que queda, no se pierde en el documento.
  await expect(lineaA.getByRole('button', { name: 'Quitar SILLA PRUEBA A' })).toBeFocused();

  // Totales de la API: 2 × 410.000 + IVA 19 %.
  await expect(dialogo.getByText('$ 820.000')).toHaveCount(2);
  await expect(dialogo.getByText('$ 155.800')).toBeVisible();
  await expect(dialogo.getByText('$ 975.800')).toBeVisible();

  // Sin código verificado escribe el correo; un error del correo se ve junto al campo.
  const correo = dialogo.getByRole('textbox', { name: 'Correo para recibir la cotización' });
  await enviar.click();
  await expect(dialogo.getByText('Escriba el correo al que enviamos la cotización.')).toBeVisible();
  await expect(correo).toBeFocused();
  await correo.fill('otro@ejemplo');
  await enviar.click();
  await expect(dialogo.getByText('Revise el correo.')).toBeVisible();
  await expect(correo).toBeFocused();
  await correo.fill('prueba@example.com');
  await enviar.click();

  const resultado = dialogo.getByRole('group', { name: 'Cotización N.º 000042' });
  await expect(resultado).toBeVisible();
  await expect(resultado).toBeFocused();
  await expect(dialogo.getByText(/La enviamos a p\*{5}@example\.com/)).toBeVisible();
  await expect(dialogo.getByRole('button', { name: 'Enviar una cotización nueva' })).toBeVisible();
  expect(cotizaciones.at(-1)).toMatchObject({ correo: 'prueba@example.com' });

  const pdf = dialogo.getByRole('button', { name: /Descargar el PDF/ });
  await pdf.click();
  await expect(dialogo.getByText('Demasiadas descargas. Espere un poco.')).toBeVisible();
  const descarga = page.waitForEvent('download');
  await pdf.click();
  expect((await descarga).suggestedFilename()).toBe('cotizacion-000042.pdf');
  await expect(dialogo.getByText('Demasiadas descargas. Espere un poco.')).toHaveCount(0);

  await page.screenshot({ path: test.info().outputPath('cotizacion.png'), fullPage: true });
});

test.describe('en un celular de 360 × 740', () => {
  test.use({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });

  test('el diálogo de la cotización cabe sin barra horizontal', async ({ page }) => {
    await simular(page);
    await entrar(page);
    await page.getByRole('textbox', { name: 'Escriba su mensaje' }).fill('Busco una silla');
    await page.getByRole('button', { name: 'Enviar', exact: true }).click();
    const abrir = page.getByRole('button', { name: /^Cotización/ });
    await expect(abrir).toContainText('1');
    await abrir.click();
    const dialogo = page.getByRole('dialog', { name: 'Mi cotización' });
    await expect(dialogo.getByRole('article', { name: /SILLA PRUEBA C/ })).toBeVisible();

    const desborda = await page.evaluate(() => {
      const d = document.querySelector('dialog[open]');
      return {
        pagina: document.documentElement.scrollWidth > window.innerWidth,
        dialogo: d ? d.scrollWidth > d.clientWidth : true,
        ancho: d ? d.getBoundingClientRect().right <= window.innerWidth : false,
      };
    });
    expect(desborda).toEqual({ pagina: false, dialogo: false, ancho: true });

    // Al quitar la única línea, el foco va al aviso de carrito vacío.
    await dialogo.getByRole('button', { name: 'Quitar SILLA PRUEBA C' }).tap();
    await expect(dialogo.getByText(/Aún no hay productos/)).toBeFocused();
    await page.screenshot({ path: test.info().outputPath('cotizacion-celular.png') });

    // «Volver con Offi» cierra la pantalla y el foco vuelve al botón que la abrió.
    await dialogo.getByRole('button', { name: 'Volver con Offi' }).tap();
    await expect(dialogo).toBeHidden();
    await expect(abrir).toBeFocused();
  });
});
