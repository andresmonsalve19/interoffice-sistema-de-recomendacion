import { type BrowserContext, expect, type Page } from '@playwright/test';

/**
 * Entrada con documento y contraseña (ADR-036), compartida por las pruebas e2e. Los clientes de
 * la semilla ficticia no traen contraseña: la primera corrida la crea y las siguientes la
 * escriben. Es un valor de prueba, solo para la base de desarrollo.
 */
export const CONTRASENA_E2E = 'mesa-verde-lampara-27';

export type Documento = { tipo: 'Persona natural' | 'Empresa'; numero: string; dv?: string };

/**
 * Prepara cada prueba: sin cookies y sin el distintivo de Next.js en desarrollo, que en la esquina
 * de abajo a la izquierda tapa «Salir» del menú lateral y «Offi» de la barra del celular
 * (`devIndicators: false` ya no lo quita en Next 16). Solo existe en `next dev`.
 */
export async function prepararContexto(contexto: BrowserContext) {
  await contexto.clearCookies();
  await contexto.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const estilo = document.createElement('style');
      estilo.textContent = 'nextjs-portal { display: none !important; }';
      document.head.append(estilo);
    });
  });
}

/** Espera a que Turnstile (clave de prueba) entregue el token antes de enviar. */
export async function esperarVerificacion(pagina: Page) {
  await expect(pagina.getByText('Verificación lista.')).toBeVisible();
}

/** Escribe el documento en la pantalla de inicio y continúa. */
export async function escribirDocumento(pagina: Page, datos: Documento) {
  await pagina.goto('/');
  await expect(pagina.getByRole('heading', { name: 'Le damos la bienvenida' })).toBeVisible();
  const nit = datos.tipo === 'Empresa';
  await pagina.getByLabel('Tipo de documento').selectOption(nit ? 'NIT' : 'CC');
  await pagina
    .getByRole('textbox', { name: nit ? 'NIT (sin el DV)' : 'Número de documento' })
    .fill(datos.numero);
  if (datos.dv !== undefined)
    await pagina.getByRole('textbox', { name: 'DV', exact: true }).fill(datos.dv);
  await esperarVerificacion(pagina);
  await pagina.getByRole('button', { name: 'Iniciar sesión' }).click();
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

/**
 * Si el asesor pide aceptar la autorización de datos vigente (los clientes de la semilla no la
 * traen; B94 punto 20), la acepta sin el seguimiento comercial. Espera al asesor.
 */
export async function aceptarAutorizacionSiPide(pagina: Page) {
  const pide = pagina.getByRole('heading', { name: /actualizamos la autorización de datos$/i });
  const asesor = pagina.getByRole('heading', { name: /^Offi.*Tu asesor virtual$/ });
  // Mientras se lee la sesión, la cabecera del asesor ya está: se espera a que termine.
  await expect(pagina.getByText('Cargando…')).toHaveCount(0);
  await expect(pide.or(asesor)).toBeVisible();
  if (await pide.isVisible()) {
    await pagina
      .getByRole('checkbox', { name: 'Acepto la autorización de tratamiento de datos personales' })
      .check();
    await pagina.getByRole('button', { name: 'Aceptar y continuar' }).click();
    await expect(asesor).toBeVisible();
  }
}

/** Entra con un cliente registrado, sea la primera vez o no, y espera al asesor. */
export async function entrar(pagina: Page, datos: Documento) {
  await escribirDocumento(pagina, datos);
  if ((await pasoDeContrasena(pagina)) === 'crear') await crearContrasena(pagina);
  else await escribirContrasena(pagina);
  await expect(pagina).toHaveURL(/\/asesor$/);
  await aceptarAutorizacionSiPide(pagina);
}
