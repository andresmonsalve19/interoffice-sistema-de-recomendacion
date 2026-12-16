import { ANOTAR_USO_SESION_MS, INACTIVIDAD_SESION_CLIENTE_MS } from '@interoffice/shared';

/**
 * Cierre por inactividad (ADR-037, docs/03 §43). La API cierra la sesión del cliente tras 30
 * minutos sin uso; la web avisa antes y deja seguir con un clic (WCAG 2.2.1), y si nadie responde
 * la cierra ella misma un poco antes que la API, para volver al inicio con el aviso y el borrador.
 *
 * Lo único que se guarda es la hora del último pedido que llegó a la API, en `localStorage`: la
 * cookie es una sola para todas las pestañas, así que el uso en una mantiene viva la de las demás.
 * No es un dato de la sesión ni de la persona.
 */
const CLAVE = 'interoffice.actividad';

/**
 * Cuándo la web cierra la sesión. La API anota el uso como mucho una vez por minuto
 * (`ANOTAR_USO_SESION_MS`), así que su cierre puede llegar hasta un minuto antes de lo que la web
 * cree; otro minuto cubre la red y el reloj de las pestañas en segundo plano.
 */
export const CIERRE_INACTIVIDAD_MS = INACTIVIDAD_SESION_CLIENTE_MS - 2 * ANOTAR_USO_SESION_MS;

/** Cuándo aparece el aviso: dos minutos antes del cierre. */
export const AVISO_INACTIVIDAD_MS = CIERRE_INACTIVIDAD_MS - 2 * 60_000;

/** Cada cuánto la página revisa el tiempo sin uso. */
export const REVISION_INACTIVIDAD_MS = 15_000;

// Si el navegador bloquea el almacenamiento, al menos cuenta el uso de esta pestaña.
let enMemoria = 0;

function almacen(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Anota que un pedido llegó a la API (la API ya contó ese uso en la sesión). */
export function anotarActividad(ahora = Date.now()): void {
  enMemoria = Math.max(enMemoria, ahora);
  const s = almacen();
  if (!s) return;
  try {
    s.setItem(CLAVE, String(ahora));
  } catch {
    // Almacenamiento lleno o bloqueado: queda el valor en memoria.
  }
}

/** El último uso conocido, de esta pestaña o de otra; 0 si no hay ninguno. */
export function ultimaActividad(): number {
  let guardada = 0;
  try {
    const valor = Number(almacen()?.getItem(CLAVE));
    if (Number.isSafeInteger(valor) && valor > 0) guardada = valor;
  } catch {
    // Sin almacenamiento: solo la memoria.
  }
  return Math.max(enMemoria, guardada);
}

export type EstadoInactividad = 'activo' | 'aviso' | 'cerrar';

/**
 * En qué punto va el tiempo sin uso. Sin ningún uso anotado no se cierra nada (la página todavía
 * no habló con la API). Una hora futura (el reloj del equipo cambió) cuenta como uso de ahora.
 */
export function estadoInactividad(ahora: number, ultima: number): EstadoInactividad {
  if (ultima <= 0) return 'activo';
  const sinUso = Math.max(0, ahora - ultima);
  if (sinUso >= CIERRE_INACTIVIDAD_MS) return 'cerrar';
  if (sinUso >= AVISO_INACTIVIDAD_MS) return 'aviso';
  return 'activo';
}

/** La hora en que la web cerrará la sesión si nadie la usa antes. */
export function horaDeCierre(ultima: number): number {
  return ultima + CIERRE_INACTIVIDAD_MS;
}

/** Avisa cuando otra pestaña anota un uso: el aviso de esta se quita sin esperar la revisión. */
export function suscribirActividad(alCambiar: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const escuchar = (evento: StorageEvent) => {
    if (evento.key === CLAVE) alCambiar();
  };
  window.addEventListener('storage', escuchar);
  return () => window.removeEventListener('storage', escuchar);
}

/** Solo para las pruebas: olvida el valor en memoria. */
export function reiniciarActividadEnMemoria(): void {
  enMemoria = 0;
}
