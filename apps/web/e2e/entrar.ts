import { expect, type Page } from '@playwright/test';

/**
 * Entrada con documento y contraseña (ADR-036), compartida por las pruebas e2e. Los clientes de
 * la semilla ficticia no traen contraseña: la primera corrida la crea y las siguientes la
 * escriben. Es un valor de prueba, solo para la base de desarrollo.
 */
export const CONTRASENA_E2E = 'mesa-verde-lampara-27';

export type Documento = { tipo: 'Persona natural' | 'Empresa'; numero: string; dv?: string };

/** Espera a que Turnstile (clave de prueba) entregue el token antes de enviar. */
export async function esperarVerificacion(pagina: Page) {
  await expect(pagina.getByText('Verificación lista.')).toBeVisible();
}

/** Escribe el documento en la pantalla de inicio y continúa. */
export async function escribirDocumento(pagina: Page, datos: Documento) {
  await pagina.goto('/');
  await expect(
    pagina.getByRole('heading', { name: 'Identifíquese para ver sus precios' }),
  ).toBeVisible();
  const nit = datos.tipo === 'Empresa';
  await pagina.getByLabel('Tipo de documento').selectOption(nit ? 'NIT' : 'CC');
  await pagina
    .getByRole('textbox', { name: nit ? 'NIT (sin el DV)' : 'Número de documento' })
    .fill(datos.numero);
  if (datos.dv !== undefined)
    await pagina.getByRole('textbox', { name: 'DV', exact: true }).fill(datos.dv);
  await esperarVerificacion(pagina);
  await pagina.getByRole('button', { name: 'Continuar' }).click();
}

/** Qué pidió la web tras el documento: crear la contraseña o escribirla. */
export async function pasoDeContrasena(pagina: Page): Promise<'crear' | 'escribir'> {
  const crear = pagina.getByRole('heading', { name: 'Cree su contraseña' });
  const escribir = pagina.getByRole('heading', { name: 'Escriba su contraseña' });
  await expect(crear.or(escribir)).toBeVisible();
  return (await crear.isVisible()) ? 'crear' : 'escribir';
}

/** Crea la contraseña (las dos casillas) y entra. */
export async function crearContrasena(pagina: Page, contrasena = CONTRASENA_E2E) {
  await pagina.getByLabel('Contraseña', { exact: true }).fill(contrasena);
  await pagina.getByLabel('Repita la contraseña').fill(contrasena);
  await esperarVerificacion(pagina);
  await pagina.getByRole('button', { name: 'Crear y entrar' }).click();
}

/** Escribe la contraseña y entra. */
export async function escribirContrasena(pagina: Page, contrasena = CONTRASENA_E2E) {
  await pagina.getByLabel('Contraseña', { exact: true }).fill(contrasena);
  await esperarVerificacion(pagina);
  await pagina.getByRole('button', { name: 'Entrar' }).click();
}

/** Entra con un cliente registrado, sea la primera vez o no, y espera al asesor. */
export async function entrar(pagina: Page, datos: Documento) {
  await escribirDocumento(pagina, datos);
  if ((await pasoDeContrasena(pagina)) === 'crear') await crearContrasena(pagina);
  else await escribirContrasena(pagina);
  await expect(pagina).toHaveURL(/\/asesor$/);
}
