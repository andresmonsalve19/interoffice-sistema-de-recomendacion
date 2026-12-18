/**
 * Lo que se pide para conectar la lectura del gasto real de un proveedor desde el panel (ADR-047).
 * Lo usa la API, que manda. El panel no depende de este paquete y repite solo lo más común para
 * avisar antes de enviar (`apps/admin/src/lib/conexion-costos.ts`): si cambia un prefijo, cambiarlo
 * en los dos.
 */

export type ProveedorCosto = 'OPENAI' | 'ANTHROPIC' | 'GOOGLE';

/**
 * La tabla de la exportación estándar de la facturación de Google Cloud:
 * `proyecto.dataset.gcp_billing_export_v1_<CUENTA>`. Se valida entera porque va dentro de la
 * consulta (no puede ir como parámetro).
 */
export const TABLA_FACTURACION =
  /^([a-z][a-z0-9-]{4,61}[a-z0-9])\.([A-Za-z0-9_]{1,1024})\.(gcp_billing_export_v1_[A-Z0-9_]{1,64})$/;

/** Cómo empieza la clave de administrador de cada proveedor (la normal de la API no sirve). */
export const PREFIJO_CLAVE_ADMIN = { OPENAI: 'sk-admin-', ANTHROPIC: 'sk-ant-admin' } as const;

/** El texto más largo que se acepta (la cuenta de servicio de Google mide unos 2,4 KB). */
export const MAX_CREDENCIAL = 12_000;

/** El problema de lo que se pegó, en palabras para el admin, o `null` si sirve. */
export function problemaCredencial(
  proveedor: ProveedorCosto,
  texto: string,
  tabla?: string | null,
): string | null {
  const limpio = texto.trim();
  if (limpio.length === 0) return 'Pegue la clave.';
  if (limpio.length > MAX_CREDENCIAL) return 'Lo que pegó es demasiado largo.';
  if (proveedor === 'GOOGLE') return problemaGoogle(limpio, tabla ?? '');
  const prefijo = PREFIJO_CLAVE_ADMIN[proveedor];
  if (/\s/.test(limpio)) return 'La clave va en una sola línea, sin espacios.';
  if (!limpio.startsWith(prefijo)) {
    return `Esa no es una clave de administrador. La que sirve empieza por ${prefijo}`;
  }
  if (limpio.length < prefijo.length + 16 || limpio.length > 500) {
    return 'La clave está incompleta. Cópiela otra vez, entera.';
  }
  return null;
}

function problemaGoogle(texto: string, tabla: string): string | null {
  let cuenta: unknown;
  try {
    cuenta = JSON.parse(texto);
  } catch {
    return 'Pegue el contenido completo del archivo .json de la cuenta de servicio.';
  }
  // Las mismas reglas del lector (apps/worker/src/costos/lectores.ts, esquemaCuentaServicio).
  const c = cuenta as Record<string, unknown> | null;
  const correo = c?.['client_email'];
  const llave = c?.['private_key'];
  if (
    !c ||
    c['type'] !== 'service_account' ||
    typeof correo !== 'string' ||
    correo.length > 200 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo) ||
    typeof llave !== 'string' ||
    llave.length < 100 ||
    llave.length > 10_000 ||
    !llave.includes('PRIVATE KEY')
  ) {
    return 'Ese archivo no es la clave de una cuenta de servicio de Google.';
  }
  if (!TABLA_FACTURACION.test(tabla.trim())) {
    return 'Escriba la tabla como proyecto.conjunto.gcp_billing_export_v1_…, tal como la muestra BigQuery.';
  }
  return null;
}

/** Los últimos 4 que se muestran (en Google, los del correo de la cuenta de servicio). */
export function ultimos4Credencial(proveedor: ProveedorCosto, texto: string): string {
  const limpio = texto.trim();
  if (proveedor !== 'GOOGLE') return limpio.slice(-4);
  try {
    const correo = (JSON.parse(limpio) as { client_email?: unknown }).client_email;
    return typeof correo === 'string' ? (correo.split('@')[0]?.slice(-4) ?? '') : '';
  } catch {
    return '';
  }
}
