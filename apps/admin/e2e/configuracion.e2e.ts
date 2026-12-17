import { expect, type Page, test } from '@playwright/test';
import { codigoTotp, CONTRASENA_E2E, esperarCodigoNuevo, primerIngreso } from './admin';

/**
 * Configuración (docs/11, etapa 7; ADR-042): un grupo con sus topes y la confirmación de la
 * identidad, y un correo editado con las palabras que se llenan solas y vuelto a su original.
 * Deja todo como estaba.
 */
test.describe.configure({ mode: 'serial' });

let pagina: Page;
let secreto: string;

async function confirmarIdentidad() {
  const dialogo = pagina.getByRole('dialog', { name: 'Confirme que es usted' });
  await dialogo.waitFor();
  await dialogo.getByLabel('Contraseña', { exact: true }).fill(CONTRASENA_E2E);
  await esperarCodigoNuevo();
  await dialogo.getByLabel('Número 1 de 6').fill(codigoTotp(secreto));
  await dialogo.getByRole('button', { name: 'Confirmar' }).click();
}

test.beforeAll(async ({ browser }) => {
  pagina = await browser.newPage({ viewport: { width: 1440, height: 980 } });
  ({ secreto } = await primerIngreso(pagina));
});

test.afterAll(async () => {
  await pagina.close();
});

test('un número fuera de su tope no se envía; dentro, se guarda con la identidad', async () => {
  await pagina.goto('/configuracion');
  await pagina.getByRole('tab', { name: 'Importaciones' }).click();
  const horas = pagina.getByLabel('La vista previa vence en');
  await expect(horas).toHaveValue('24');

  await horas.fill('99');
  await pagina.getByRole('button', { name: 'Guardar los cambios' }).click();
  await expect(pagina.getByText('Escriba un número entero entre 1 y 24.')).toBeVisible();
  await expect(horas).toBeFocused();
  await expect(pagina.getByRole('dialog')).toHaveCount(0);

  await horas.fill('12');
  await pagina.getByRole('button', { name: 'Guardar los cambios' }).click();
  await confirmarIdentidad();
  await expect(
    pagina
      .getByRole('status')
      .filter({ hasText: 'Cambios guardados en «Importaciones». Quedan en la auditoría.' }),
  ).toBeVisible();

  // Sin cambios no se envía nada.
  await pagina.getByRole('button', { name: 'Guardar los cambios' }).click();
  await expect(
    pagina.getByRole('status').filter({ hasText: 'No hay cambios que guardar.' }),
  ).toBeVisible();

  // Vuelve a como estaba (la identidad sigue confirmada unos minutos).
  await horas.fill('24');
  await pagina.getByRole('button', { name: 'Guardar los cambios' }).click();
  await expect(
    pagina.getByRole('status').filter({ hasText: 'Cambios guardados en «Importaciones»' }),
  ).toBeVisible();
});

test('un correo se edita con las palabras que se llenan solas y vuelve a su original', async () => {
  await pagina.getByRole('tab', { name: 'Correos' }).click();
  await pagina.getByRole('button', { name: 'Editar el correo «Contraseña creada»' }).click();
  const editor = pagina.getByRole('dialog', { name: 'Contraseña creada' });
  const texto = editor.getByLabel('Texto del correo');

  await texto.fill('Hola.\nLlame al ');
  await expect(editor.getByText(/Falta \{telefonos\} en el texto/)).toBeVisible();
  await editor.getByRole('button', { name: /^Poner \{telefonos\}/ }).click();
  await expect(texto).toHaveValue('Hola.\nLlame al {telefonos}');
  await expect(editor.getByText(/Falta \{telefonos\}/)).toHaveCount(0);
  await expect(editor.getByLabel('Vista previa con datos de ejemplo')).toContainText(
    'Llame al 313 529 34 49 o al 314 594 89 23',
  );
  await editor.getByRole('button', { name: 'Guardar el correo' }).click();
  await expect(
    pagina
      .getByRole('status')
      .filter({ hasText: 'Correo guardado. Los próximos envíos usan el texto nuevo.' }),
  ).toBeVisible();
  await expect(pagina.getByRole('listitem').filter({ hasText: 'Contraseña creada' })).toContainText(
    'Editado',
  );

  await pagina
    .getByRole('button', { name: 'Restaurar el original de «Contraseña creada»' })
    .click();
  await pagina
    .getByRole('dialog', { name: '¿Volver al texto original?' })
    .getByRole('button', { name: 'Sí, volver al original' })
    .click();
  await expect(
    pagina.getByRole('status').filter({ hasText: 'El correo volvió a su texto original.' }),
  ).toBeVisible();
  await expect(pagina.getByRole('listitem').filter({ hasText: 'Contraseña creada' })).toContainText(
    'Texto original',
  );
});
