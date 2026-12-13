/**
 * Cuando la sesión termina mientras se usa el asesor (vence, otra pestaña sale o se identifica
 * otra persona), se vuelve al inicio con un aviso y lo que se estaba escribiendo se recupera al
 * entrar de nuevo (WCAG 2.2.1 y 3.3.7, tarea 6.5). Se guarda en `sessionStorage`: solo esta
 * pestaña lo ve y se borra al cerrarla. Al salir a propósito no se guarda nada.
 *
 * Vale 10 minutos: en un computador compartido, quien se identifique después en la misma pestaña
 * no ve lo que escribió otra persona (docs/03 §32).
 */
const CLAVE_AVISO = 'interoffice.fin-sesion';
const CLAVE_BORRADOR = 'interoffice.borrador';
export const VIGENCIA_FIN_SESION_MS = 10 * 60 * 1000;

/** Lo que el inicio dice cuando la sesión terminó sin que la persona saliera. */
export const AVISO_FIN_SESION = 'Su sesión terminó. Identifíquese de nuevo para seguir.';

function almacen(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    // Almacenamiento bloqueado por el navegador: se sigue sin aviso ni borrador.
    return null;
  }
}

/** Marca el fin de la sesión y guarda el borrador, si hay. */
export function marcarFinSesion(borrador: string): void {
  const s = almacen();
  if (!s) return;
  try {
    const hasta = String(Date.now() + VIGENCIA_FIN_SESION_MS);
    s.setItem(CLAVE_AVISO, hasta);
    if (borrador.trim()) s.setItem(CLAVE_BORRADOR, JSON.stringify({ hasta, texto: borrador }));
    else s.removeItem(CLAVE_BORRADOR);
  } catch {
    // Sin espacio: no pasa nada.
  }
}

/** ¿Hay que avisar que la sesión terminó? Se lee una sola vez. */
export function tomarAvisoFinSesion(): boolean {
  const s = almacen();
  if (!s) return false;
  const hasta = s.getItem(CLAVE_AVISO);
  s.removeItem(CLAVE_AVISO);
  return vigente(hasta);
}

/** El borrador guardado al terminar la sesión; se lee una sola vez. */
export function tomarBorrador(): string {
  const s = almacen();
  if (!s) return '';
  const guardado = s.getItem(CLAVE_BORRADOR);
  s.removeItem(CLAVE_BORRADOR);
  if (!guardado) return '';
  try {
    const { hasta, texto } = JSON.parse(guardado) as { hasta?: unknown; texto?: unknown };
    return typeof hasta === 'string' && vigente(hasta) && typeof texto === 'string' ? texto : '';
  } catch {
    return '';
  }
}

function vigente(hasta: string | null): boolean {
  const limite = Number(hasta);
  return Number.isFinite(limite) && Date.now() <= limite;
}

/** Al salir a propósito no queda nada de antes. */
export function olvidarFinSesion(): void {
  const s = almacen();
  s?.removeItem(CLAVE_AVISO);
  s?.removeItem(CLAVE_BORRADOR);
}
