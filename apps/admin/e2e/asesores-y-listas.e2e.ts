import { expect, type Locator, type Page, test } from '@playwright/test';
import { codigoTotp, CONTRASENA_E2E, esperarCodigoNuevo, primerIngreso } from './admin';

/**
 * Pedido del 2026-12-21 (ADR-051): «Confirme que es usted» centrado; los asesores comerciales en
 * Empresa y contacto; los textos legales editables; los interruptores de la IA que se encienden;
 * las listas que se agregan; la imagen al crear un producto; y los agentes sin pedir la identidad.
 * Deja la configuración como estaba. No publica textos legales: una versión no se puede borrar
 * (eso lo prueba la integración de la API, que la deshace con su transacción).
 */
test.describe.configure({ mode: 'serial' });

let pagina: Page;
let secreto: string;

const dialogoIdentidad = () => pagina.getByRole('dialog', { name: 'Confirme que es usted' });

/** Confirma la identidad si el panel la pide (vale unos minutos tras confirmarla). */
async function confirmarSiPide() {
  const dialogo = dialogoIdentidad();
  const pidio = await dialogo
    .waitFor({ timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  if (!pidio) return;
  await dialogo.getByLabel('Contraseña', { exact: true }).fill(CONTRASENA_E2E);
  await esperarCodigoNuevo();
  await dialogo.getByLabel('Número 1 de 6').fill(codigoTotp(secreto));
  await dialogo.getByRole('button', { name: 'Confirmar' }).click();
  await expect(dialogo).toBeHidden();
}

/** El centro horizontal de un elemento, en px. */
async function centro(elemento: Locator): Promise<number> {
  const caja = await elemento.boundingBox();
  if (!caja) throw new Error('El elemento no está a la vista.');
  return caja.x + caja.width / 2;
}

/** Una imagen PNG de 2×2 px, válida para la API (la recodifica a WebP). */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==',
  'base64',
);

test.beforeAll(async ({ browser }) => {
  pagina = await browser.newPage({ viewport: { width: 1440, height: 980 } });
  ({ secreto } = await primerIngreso(pagina));
});

test.afterAll(async () => {
  await pagina.close();
});

/** Nombre y celular propios de cada corrida: una corrida que falló no estorba a la siguiente. */
const VEZ = String(Date.now()).slice(-7);
const NOMBRE = `Ana Prueba ${[...VEZ].map((d) => 'ABCDEFGHIJ'[Number(d)]).join('')}`;
const CELULAR = `300 ${VEZ.slice(0, 3)} ${VEZ.slice(3, 5)} ${VEZ.slice(5)}`;

test('los asesores se agregan, se editan y se eliminan; «Confirme que es usted» va centrado', async () => {
  await pagina.goto('/configuracion');
  await pagina.getByRole('tab', { name: 'Empresa y contacto' }).click();
  const seccion = pagina.getByRole('region', { name: 'Asesores comerciales' });
  const lista = seccion.getByRole('list', { name: 'Asesores comerciales' });
  await expect(lista.getByRole('listitem').first()).toBeVisible();
  const antes = await lista.getByRole('listitem').count();
  await seccion.getByRole('button', { name: 'Agregar asesor' }).click();
  const editor = pagina.getByRole('dialog', { name: 'Agregar asesor' });
  // Sin datos no se envía: cada campo dice qué falta.
  await editor.getByRole('button', { name: 'Agregar' }).click();
  await expect(editor.getByText('Escriba el nombre del asesor.')).toBeVisible();
  await editor.getByLabel('Nombre').fill(NOMBRE);
  await editor.getByLabel('Celular con WhatsApp').fill('605 123 45 67');
  await editor.getByRole('button', { name: 'Agregar' }).click();
  await expect(editor.getByText(/celular de 10 dígitos/)).toBeVisible();
  await editor.getByLabel('Celular con WhatsApp').fill(CELULAR);
  await editor.getByRole('button', { name: 'Agregar' }).click();

  // Guardar los asesores pide la identidad, en una ventana con todo centrado.
  const identidad = dialogoIdentidad();
  await identidad.waitFor();
  const medio = await centro(identidad);
  for (const elemento of [
    identidad.getByRole('heading', { name: 'Confirme que es usted' }),
    identidad.locator('span[aria-hidden="true"]').first(),
    identidad.getByRole('group', { name: 'Código de su aplicación' }),
    identidad.getByText('Contraseña', { exact: true }),
  ]) {
    expect(Math.abs((await centro(elemento)) - medio)).toBeLessThan(2);
  }
  const confirmar = await centro(identidad.getByRole('button', { name: 'Confirmar' }));
  const cancelar = await centro(identidad.getByRole('button', { name: 'Cancelar' }));
  expect(Math.abs((confirmar + cancelar) / 2 - medio)).toBeLessThan(2);
  await expect(identidad.getByRole('heading', { name: 'Confirme que es usted' })).toHaveCSS(
    'text-align',
    'center',
  );
  await confirmarSiPide();

  await expect(editor).toBeHidden();
  await expect(
    seccion.getByText(`${NOMBRE} ya sale en el sitio como «Hablar con ${NOMBRE}».`),
  ).toBeVisible();
  await expect(lista.getByRole('listitem')).toHaveCount(antes + 1);

  await seccion.getByRole('button', { name: `Editar a ${NOMBRE}` }).click();
  const datos = pagina.getByRole('dialog', { name: 'Datos del asesor' });
  await datos.getByLabel('Nombre').fill(`${NOMBRE} María`);
  await datos.getByRole('button', { name: 'Guardar' }).click();
  await confirmarSiPide();
  await expect(datos).toBeHidden();
  await expect(lista.getByText(`${NOMBRE} María`)).toBeVisible();

  await seccion.getByRole('button', { name: `Eliminar a ${NOMBRE} María` }).click();
  const quitar = pagina.getByRole('alertdialog', { name: `¿Eliminar a ${NOMBRE} María?` });
  await quitar.getByRole('button', { name: 'Eliminar' }).click();
  await confirmarSiPide();
  await expect(quitar).toBeHidden();
  await expect(lista.getByRole('listitem')).toHaveCount(antes);
});

test('los textos legales se ven con su versión y se abren para editar', async () => {
  await pagina.getByRole('tab', { name: 'Clientes y acceso' }).click();
  const seccion = pagina.getByRole('region', { name: 'Textos legales' });
  for (const nombre of [
    'Autorización de datos',
    'Casilla del seguimiento comercial',
    'Política de tratamiento de datos',
  ]) {
    await expect(seccion.getByRole('heading', { name: new RegExp(`^${nombre}`) })).toContainText(
      'Versión',
    );
  }
  await seccion.getByRole('button', { name: 'Editar: Autorización de datos' }).click();
  const editor = pagina.getByRole('dialog', { name: 'Autorización de datos' });
  const texto = editor.getByLabel('Texto');
  await expect(texto).toHaveValue(/NIT 901\.735\.027-1/);
  // Muy corto no se publica (y no se llega a pedir la identidad).
  await texto.fill('Muy corto.');
  await editor.getByRole('button', { name: 'Publicar el texto' }).click();
  await expect(editor.getByText(/Es muy corto/)).toBeVisible();
  await expect(dialogoIdentidad()).toBeHidden();
  await editor.getByRole('button', { name: 'Cancelar' }).click();
  await expect(editor).toBeHidden();

  await seccion
    .getByRole('button', { name: 'Ver las versiones: Política de tratamiento de datos' })
    .click();
  const versiones = pagina.getByRole('dialog', { name: /^Versiones: Política/ });
  await expect(versiones.getByText('La que trae el sistema')).toBeVisible();
  await versiones.getByRole('button', { name: 'Cerrar' }).first().click();
});

test('las funciones de mejora de la IA se encienden y se apagan', async () => {
  await pagina.getByRole('tab', { name: 'Inteligencia artificial' }).click();
  const interruptor = pagina.getByRole('switch', {
    name: 'Calificar las conversaciones terminadas',
  });
  await expect(pagina.getByText('Apagado por el servidor')).toHaveCount(0);
  const estaba = await interruptor.isChecked();
  for (const encendido of [!estaba, estaba]) {
    await interruptor.setChecked(encendido);
    await pagina.getByRole('button', { name: 'Guardar los cambios' }).last().click();
    await confirmarSiPide();
    await expect(
      pagina.getByText('Cambios guardados en «Inteligencia artificial».', { exact: false }),
    ).toBeVisible();
    await pagina.reload();
    await pagina.getByRole('tab', { name: 'Inteligencia artificial' }).click();
    await expect(interruptor).toBeChecked({ checked: encendido });
  }
});

test('una lista nueva se crea vacía, con el número siguiente, y se borra', async () => {
  await pagina.goto('/listas');
  await pagina.getByRole('button', { name: 'Nueva lista' }).click();
  const dialogo = pagina.getByRole('dialog', { name: 'Nueva lista de precios' });
  await dialogo.getByLabel('Nombre').fill(`Mayoristas E2E ${VEZ}`);
  await dialogo.getByRole('button', { name: 'Crear lista' }).click();
  await expect(dialogo).toBeHidden();
  const creada = pagina.getByRole('link', {
    name: new RegExp(`^Lista \\d+ · Mayoristas E2E ${VEZ}$`),
  });
  await expect(creada).toBeVisible();
  await expect(pagina.getByText(/creada, sin precios todavía/)).toBeVisible();

  const numero = /^Lista (\d+)/.exec((await creada.textContent()) ?? '')?.[1];
  expect(numero).toBeTruthy();

  // Los productos y «Nuevo producto» la muestran, con su precio opcional.
  await pagina.goto('/productos');
  await pagina.getByRole('columnheader', { name: `Lista ${numero}` }).waitFor();
  await pagina.getByRole('button', { name: 'Nuevo producto' }).click();
  const nuevo = pagina.getByRole('dialog', { name: 'Nuevo producto' });
  await expect(nuevo.getByLabel(`Precio lista ${numero}, sin IVA (opcional)`)).toBeVisible();
  await nuevo.getByRole('button', { name: 'Cancelar' }).click();

  await pagina.goto('/listas');
  await creada.click();
  await pagina.getByRole('button', { name: 'Borrar la lista' }).click();
  const borrar = pagina.getByRole('alertdialog', {
    name: new RegExp(`^¿Borrar la lista \\d+ · Mayoristas E2E ${VEZ}\\?$`),
  });
  await borrar.getByRole('button', { name: 'Borrar' }).click();
  await confirmarSiPide();
  await expect(pagina).toHaveURL(/\/listas$/);
  await expect(pagina.getByRole('link', { name: new RegExp(`Mayoristas E2E ${VEZ}`) })).toHaveCount(
    0,
  );
});

test('«Nuevo producto» sube la imagen con su vista previa', async () => {
  const referencia = `E2E IMG ${Date.now()}`;
  await pagina.goto('/productos');
  await pagina.getByRole('columnheader', { name: 'Lista 1' }).waitFor();
  await pagina.getByRole('button', { name: 'Nuevo producto' }).click();
  const dialogo = pagina.getByRole('dialog', { name: 'Nuevo producto' });
  await dialogo.getByLabel('Referencia').fill(referencia);
  await dialogo.getByLabel('Nombre').fill('Silla con imagen e2e');
  await dialogo.getByLabel('Unidades en stock').fill('3');
  await dialogo.getByLabel('Precio lista 1, sin IVA').fill('100000');
  await dialogo.getByLabel('Precio lista 2, sin IVA').fill('90000');
  await dialogo.getByLabel('Descripción').fill('Silla de prueba con imagen para las pruebas e2e.');
  // Un archivo que no es imagen se rechaza antes de enviar.
  await dialogo
    .locator('input[type="file"]')
    .setInputFiles({ name: 'nota.txt', mimeType: 'text/plain', buffer: Buffer.from('hola') });
  await expect(dialogo.getByText('Elija una imagen JPG, PNG o WebP.')).toBeVisible();
  await dialogo
    .locator('input[type="file"]')
    .setInputFiles({ name: 'silla.png', mimeType: 'image/png', buffer: PNG });
  await expect(
    dialogo.getByRole('img', { name: 'Vista previa de la imagen elegida' }),
  ).toBeVisible();
  await expect(dialogo.getByText('silla.png')).toBeVisible();
  await dialogo.getByRole('button', { name: 'Crear producto' }).click();
  await expect(dialogo).toBeHidden();
  await expect(pagina.getByText(`${referencia} creado. Queda en la auditoría.`)).toBeVisible();

  // En la tabla ya se ve su miniatura; en la ficha, como imagen principal.
  await pagina.getByLabel('Buscar').fill(referencia);
  await expect(pagina.locator('tbody tr')).toHaveCount(1);
  await pagina.getByRole('link', { name: referencia }).click();
  await pagina.waitForURL(/\/productos\/[0-9a-f-]{36}$/);
  await expect(pagina.getByRole('button', { name: 'Cambiar la imagen' })).toBeVisible();
});

test('el agente guarda su modelo, activa una versión y vuelve a la anterior sin pedir la identidad', async ({
  browser,
}) => {
  // Un admin recién entrado: nunca confirmó su identidad, así que una acción que la pidiera
  // abriría «Confirme que es usted» (ADR-051). Necesita el modelo del Guardián y los prompts
  // iniciales en la base local (`ia prompts-iniciales --activar`).
  const nueva = await browser.newPage({ viewport: { width: 1440, height: 980 } });
  await primerIngreso(nueva);
  const identidad = nueva.getByRole('dialog', { name: 'Confirme que es usted' });

  await nueva.goto('/ia/GUARDIAN');
  const modelo = nueva.getByRole('combobox', { name: 'Modelo', exact: true });
  await modelo.waitFor();
  // Mientras cargan los modelos el campo está deshabilitado; si sigue así, no hay modelo.
  const conModelo = await expect(modelo)
    .toBeEnabled({ timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  test.skip(!conModelo, 'El Guardián no tiene modelo en esta base.');
  const tope = nueva.getByLabel('Tope de tokens por respuesta');
  const estaba = Number((await tope.inputValue()).replace(/\D/g, ''));
  for (const valor of [estaba + 1, estaba]) {
    await tope.fill(String(valor));
    await nueva.getByRole('button', { name: 'Guardar', exact: true }).click();
    await expect(nueva.getByText('Modelo del Guardián de políticas guardado.')).toBeVisible();
    await expect(identidad).toBeHidden();
  }

  await nueva.goto('/ia/EVALUADOR');
  const texto = nueva.getByLabel('Texto del prompt');
  await expect(texto).not.toHaveValue('');
  const activa = /Versión (\d+)/.exec(
    (await nueva
      .getByRole('button', { name: /^Versión \d+$/ })
      .last()
      .textContent()) ?? '',
  )?.[1];
  await texto.fill(`${await texto.inputValue()} Prueba e2e.`);
  await nueva.getByRole('button', { name: 'Guardar como borrador nuevo' }).click();
  const guardado = nueva.getByText(/^Borrador guardado: es la versión (\d+)\.$/);
  await expect(guardado).toBeVisible();
  const nuevaVersion = /versión (\d+)/.exec((await guardado.textContent()) ?? '')![1];

  await nueva.getByRole('button', { name: 'Activar esta versión' }).click();
  await nueva
    .getByRole('dialog', { name: `¿Activar la versión ${nuevaVersion}?` })
    .getByRole('button', { name: 'Activar', exact: true })
    .click();
  await expect(identidad).toBeHidden();
  await expect(
    nueva.getByText(new RegExp(`^La versión ${nuevaVersion} quedó activa`)),
  ).toBeVisible();

  // Volver a la anterior: se abre en «Versiones del prompt» y se activa.
  await nueva.getByRole('button', { name: `Versión ${activa}`, exact: true }).click();
  await nueva.getByRole('button', { name: 'Activar esta versión' }).click();
  await nueva
    .getByRole('dialog', { name: `¿Activar la versión ${activa}?` })
    .getByRole('button', { name: 'Activar', exact: true })
    .click();
  await expect(identidad).toBeHidden();
  await expect(nueva.getByText(new RegExp(`^La versión ${activa} quedó activa`))).toBeVisible();
  await nueva.close();
});
