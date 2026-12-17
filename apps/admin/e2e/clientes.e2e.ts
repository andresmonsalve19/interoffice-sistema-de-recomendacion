import { expect, type Page, test } from '@playwright/test';
import { codigoTotp, CONTRASENA_E2E, esperarCodigoNuevo, primerIngreso } from './admin';

/**
 * Clientes rediseñados (docs/11, etapa 3): filtros en vivo, «Nuevo cliente» con NIT y DV, la ficha
 * en dos columnas y «Eliminar al cliente» con reautenticación. Crea su propio cliente con un NIT
 * único y lo borra al final.
 */
test.describe.configure({ mode: 'serial' });

let pagina: Page;
let secreto: string;
const NIT = `8${String(Date.now()).slice(-8)}`;
const NOMBRE = `EMPRESA E2E ${NIT}`;

/** DV del NIT con el algoritmo de la DIAN (el mismo que revisa la API). */
function dvDe(nit: string): number {
  const pesos = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];
  const suma = [...nit]
    .reverse()
    .reduce((total, cifra, indice) => total + Number(cifra) * (pesos[indice] ?? 0), 0);
  const resto = suma % 11;
  return resto > 1 ? 11 - resto : resto;
}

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

test('«Nuevo cliente» revisa el DV y crea la empresa con NIT', async () => {
  await pagina.goto('/clientes');
  await pagina.getByRole('region', { name: 'Clientes' }).waitFor();
  await expect(pagina.getByLabel('Datos de prueba')).toHaveCount(0);
  await pagina.getByRole('button', { name: 'Nuevo cliente' }).click();
  const dialogo = pagina.getByRole('dialog', { name: 'Nuevo cliente' });
  await expect(dialogo.getByLabel('Tipo de cliente')).toBeFocused();
  // Una empresa va con NIT: el tipo de documento queda fijo.
  await expect(dialogo.getByLabel('Tipo de documento')).toBeDisabled();

  await dialogo.getByLabel('Nombre o razón social').fill(NOMBRE);
  await dialogo.getByLabel('Número de documento').fill(NIT);
  await dialogo.getByLabel('DV').fill(String((dvDe(NIT) + 1) % 10));
  await dialogo.getByLabel('Correo').fill(`e2e.${NIT}@example.com`);
  await dialogo.getByRole('button', { name: 'Crear cliente' }).click();
  // La API revisa el DV contra el NIT y marca el campo.
  await expect(dialogo.getByLabel('DV')).toHaveAttribute('aria-invalid', 'true');
  await expect(dialogo.getByLabel('DV')).toBeFocused();

  await dialogo.getByLabel('DV').fill(String(dvDe(NIT)));
  await dialogo.getByRole('button', { name: 'Crear cliente' }).click();
  await expect(dialogo).toBeHidden();
  await expect(
    pagina.getByText(`Cliente ${NOMBRE} creado. Ya puede identificarse en el asesor`),
  ).toBeVisible();
});

test('una persona natural empieza con cédula y sin DV; Cancelar vuelve al botón', async () => {
  const abrir = pagina.getByRole('button', { name: 'Nuevo cliente' });
  await abrir.click();
  const dialogo = pagina.getByRole('dialog', { name: 'Nuevo cliente' });
  await dialogo.getByLabel('Tipo de cliente').selectOption('PERSONA_NATURAL');
  await expect(dialogo.getByLabel('Tipo de documento')).toHaveValue('CC');
  await expect(dialogo.getByLabel('DV')).toHaveCount(0);
  // Con campos vacíos, cada uno dice su error y el foco va al primero.
  await dialogo.getByRole('button', { name: 'Crear cliente' }).click();
  await expect(dialogo.getByLabel('Nombre o razón social')).toBeFocused();
  await expect(dialogo.getByText('Escriba el número de documento.')).toBeVisible();
  await dialogo.getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialogo).toBeHidden();
  await expect(abrir).toBeFocused();
});

test('la búsqueda filtra al escribir y el nombre abre la ficha', async () => {
  await pagina.getByLabel('Buscar').fill(NIT);
  await expect(pagina).toHaveURL(new RegExp(`q=${NIT}`));
  const filas = pagina.locator('tbody tr');
  await expect(filas).toHaveCount(1);
  await expect(filas.first()).toContainText(`NIT ${NIT}-${dvDe(NIT)}`);
  await pagina.getByRole('link', { name: NOMBRE }).click();
  await pagina.getByRole('heading', { name: 'Datos del cliente' }).waitFor();
  await expect(pagina.getByRole('heading', { level: 1, name: NOMBRE })).toBeVisible();
  await expect(pagina.getByRole('link', { name: 'Historial de cambios' })).toBeVisible();
  await expect(pagina.getByRole('heading', { name: 'Contraseña' })).toBeVisible();
});

test('la ficha guarda el correo nuevo', async () => {
  await pagina.getByLabel('Correo').fill(`e2e.cambio.${NIT}@example.com`);
  await pagina.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(pagina.getByText('Cliente guardado.')).toBeVisible();
});

test('«Eliminar al cliente» pide confirmar y vuelve a la lista', async () => {
  await pagina.getByRole('button', { name: 'Eliminar cliente…' }).click();
  const dialogo = pagina.getByRole('alertdialog', { name: `¿Eliminar a ${NOMBRE} y sus datos?` });
  await expect(dialogo.getByRole('button', { name: 'Cancelar' })).toBeFocused();
  await dialogo.getByRole('button', { name: 'Eliminar', exact: true }).click();
  await confirmarIdentidad();
  await expect(pagina.getByText('Se eliminó el cliente y sus datos.')).toBeVisible();
  // El aviso se muestra una vez: sale de la dirección.
  await expect(pagina).toHaveURL(/\/clientes$/);
});

test('en el celular, Clientes y la ficha se ven sin desbordar la página', async () => {
  await pagina.setViewportSize({ width: 390, height: 844 });
  await pagina.goto('/clientes');
  await pagina.getByRole('region', { name: 'Clientes' }).waitFor();
  expect(await pagina.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    390,
  );
  await pagina.locator('tbody th a').first().click();
  await pagina.getByRole('heading', { name: 'Datos del cliente' }).waitFor();
  expect(await pagina.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    390,
  );
});
