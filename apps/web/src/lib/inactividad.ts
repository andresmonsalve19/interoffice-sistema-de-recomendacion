import { ANOTAR_USO_SESION_MS, INACTIVIDAD_SESION_CLIENTE_MS } from '@interoffice/shared';

/**
 * Cierre por inactividad (ADR-037, docs/03 §43). La API cierra la sesión del cliente tras 30
 * minutos sin uso; la web avisa antes y deja seguir con un clic (WCAG 2.2.1), y si nadie responde
 * la cierra ella misma un poco antes que la API, para volver al inicio con el aviso y el borrador.
 *
 * Lo único que se guarda es la hora del último pedido que llegó a la API, en `localStorage`: la
 * cookie es una sola para todas las pestañas, así que el uso en una mantiene viva la de las demás.
 * La misma hora va también por un `BroadcastChannel`, por si el navegador bloquea el
 * almacenamiento: sin eso, una pestaña quieta cerraría la sesión que otra está usando. No es un
 * dato de la sesión ni de la persona.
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

/**
 * Los tiempos que rigen: los de arriba, o los que salen de los minutos sin uso de Configuración
 * (ADR-042, entre 10 y 30) cuando la web los recibe (`fijarMinutosSinUso`).
 */
let cierreMs = CIERRE_INACTIVIDAD_MS;
let avisoMs = AVISO_INACTIVIDAD_MS;

/** Los tiempos de la web para `minutos` sin uso en la API, con el mismo margen de arriba. */
export function tiemposInactividad(minutos: number): { cierre: number; aviso: number } {
  const api = Math.min(minutos * 60_000, INACTIVIDAD_SESION_CLIENTE_MS);
  const cierre = api - 2 * ANOTAR_USO_SESION_MS;
  return { cierre, aviso: cierre - 2 * 60_000 };
}

/** Pone los tiempos de los minutos sin uso de Configuración. Un valor raro no cambia nada. */
export function fijarMinutosSinUso(minutos: number): void {
  if (!Number.isInteger(minutos) || minutos < 10 || minutos > 30) return;
  ({ cierre: cierreMs, aviso: avisoMs } = tiemposInactividad(minutos));
}

/** Cada cuánto la página revisa el tiempo sin uso. */
export const REVISION_INACTIVIDAD_MS = 15_000;

// Si el navegador bloquea el almacenamiento, al menos cuenta el uso de esta pestaña.
let enMemoria = 0;

const oyentes = new Set<() => void>();
let canal: BroadcastChannel | null | undefined;

/** El canal entre pestañas, creado una vez; `null` si el navegador no lo tiene. */
function canalActividad(): BroadcastChannel | null {
  if (canal !== undefined) return canal;
  canal =
    typeof window !== 'undefined' && typeof BroadcastChannel === 'function'
      ? new BroadcastChannel(CLAVE)
      : null;
  if (canal) {
    canal.onmessage = (evento: MessageEvent) => {
      const valor = Number(evento.data);
      if (!Number.isSafeInteger(valor) || valor <= 0) return;
      enMemoria = Math.max(enMemoria, valor);
      for (const oyente of oyentes) oyente();
    };
  }
  return canal;
}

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
  try {
    canalActividad()?.postMessage(ahora);
  } catch {
    // Canal cerrado: queda el almacenamiento.
  }
  const s = almacen();
  if (!s) return;
  try {
    s.setItem(CLAVE, String(ahora));
  } catch {
    // Almacenamiento lleno o bloqueado: quedan la memoria y el canal.
  }
}

/**
 * Si una respuesta cuenta como uso. Un 5xx (la API caída, o el proxy durante un despliegue) no
 * pasó por la revisión de la sesión, así que la API no lo contó y la web tampoco debe.
 */
export function respuestaCuentaComoUso(estado: number): boolean {
  return estado > 0 && estado < 500;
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
  if (sinUso >= cierreMs) return 'cerrar';
  if (sinUso >= avisoMs) return 'aviso';
  return 'activo';
}

/** La hora en que la web cerrará la sesión si nadie la usa antes. */
export function horaDeCierre(ultima: number): number {
  return ultima + cierreMs;
}

/** Avisa cuando otra pestaña anota un uso: el aviso de esta se quita sin esperar la revisión. */
export function suscribirActividad(alCambiar: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const escuchar = (evento: StorageEvent) => {
    if (evento.key === CLAVE) alCambiar();
  };
  window.addEventListener('storage', escuchar);
  canalActividad();
  oyentes.add(alCambiar);
  return () => {
    window.removeEventListener('storage', escuchar);
    oyentes.delete(alCambiar);
  };
}

/** Solo para las pruebas: olvida el valor en memoria. */
export function reiniciarActividadEnMemoria(): void {
  enMemoria = 0;
  canal?.close();
  canal = undefined;
  oyentes.clear();
}
