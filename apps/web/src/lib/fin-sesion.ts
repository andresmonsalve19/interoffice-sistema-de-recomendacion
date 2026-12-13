/**
 * Cuando la sesión termina mientras se usa el asesor (vence, otra pestaña sale o se identifica
 * otra persona), se vuelve al inicio con un aviso y lo que se estaba escribiendo se recupera al
 * entrar de nuevo (WCAG 2.2.1 y 3.3.7, tarea 6.5). Se guarda en `sessionStorage`: solo esta
 * pestaña lo ve y se borra al cerrarla. Al salir a propósito no se guarda nada.
 */
const CLAVE_AVISO = 'interoffice.fin-sesion';
const CLAVE_BORRADOR = 'interoffice.borrador';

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
    s.setItem(CLAVE_AVISO, '1');
    if (borrador.trim()) s.setItem(CLAVE_BORRADOR, borrador);
    else s.removeItem(CLAVE_BORRADOR);
  } catch {
    // Sin espacio: no pasa nada.
  }
}

/** ¿Hay que avisar que la sesión terminó? Se lee una sola vez. */
export function tomarAvisoFinSesion(): boolean {
  const s = almacen();
  if (!s) return false;
  const hay = s.getItem(CLAVE_AVISO) !== null;
  s.removeItem(CLAVE_AVISO);
  return hay;
}

/** El borrador guardado al terminar la sesión; se lee una sola vez. */
export function tomarBorrador(): string {
  const s = almacen();
  if (!s) return '';
  const borrador = s.getItem(CLAVE_BORRADOR) ?? '';
  s.removeItem(CLAVE_BORRADOR);
  return borrador;
}

/** Al salir a propósito no queda nada de antes. */
export function olvidarFinSesion(): void {
  const s = almacen();
  s?.removeItem(CLAVE_AVISO);
  s?.removeItem(CLAVE_BORRADOR);
}
