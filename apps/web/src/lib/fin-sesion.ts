import { LARGO_MAXIMO_MENSAJE_CHAT } from '@interoffice/shared';

/**
 * Cuando la sesión termina mientras se usa el asesor (vence, o en otra pestaña se identifica otra
 * persona), se vuelve al inicio con un aviso y lo que se estaba escribiendo se recupera al entrar
 * de nuevo (WCAG 2.2.1 y 3.3.7, tarea 6.5). Va en `sessionStorage`, de esta pestaña (docs/03 §32):
 *
 * - El borrador queda atado a la etiqueta del cliente que lo escribió y solo vuelve a una sesión
 *   del mismo cliente: en un computador compartido no pasa a otra persona.
 * - Vale 10 minutos desde lo último que hizo la persona (una tecla o una respuesta), no desde que
 *   la web notó el fin de la sesión, que puede ser horas después.
 * - Se lee una sola vez. Al salir a propósito, en esta pestaña o en otra, no se guarda nada.
 */
const CLAVE_AVISO = 'interoffice.fin-sesion';
const CLAVE_BORRADOR = 'interoffice.borrador';
export const VIGENCIA_FIN_SESION_MS = 10 * 60 * 1000;

/** Lo que el inicio dice cuando la sesión terminó sin que la persona saliera. */
export const AVISO_FIN_SESION = 'Su sesión terminó. Identifíquese de nuevo para seguir.';

// Caracteres de control, salvo el salto de línea y el tabulador, que sí se escriben en el campo.
// eslint-disable-next-line no-control-regex -- justamente se buscan los de control
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/;

function almacen(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    // Almacenamiento bloqueado por el navegador: se sigue sin aviso ni borrador.
    return null;
  }
}

/** De quién es el borrador y desde cuándo cuenta la vigencia. */
export interface DuenoBorrador {
  /** La etiqueta del cliente de la sesión que terminó; sin ella, no se guarda el borrador. */
  etiqueta: string | null;
  /** Lo último que hizo la persona (ms). */
  actividad: number;
}

/** Marca el fin de la sesión y guarda el borrador, si hay y todavía vale. */
export function marcarFinSesion(borrador: string, dueno: DuenoBorrador): void {
  const s = almacen();
  if (!s) return;
  try {
    s.setItem(CLAVE_AVISO, String(Date.now() + VIGENCIA_FIN_SESION_MS));
    const hasta = Math.min(dueno.actividad, Date.now()) + VIGENCIA_FIN_SESION_MS;
    if (borrador.trim() && dueno.etiqueta && vigente(hasta)) {
      s.setItem(
        CLAVE_BORRADOR,
        JSON.stringify({
          hasta: String(hasta),
          etiqueta: dueno.etiqueta,
          // Lo enviado más lo escrito después puede pasar del tope del campo.
          texto: borrador.slice(0, LARGO_MAXIMO_MENSAJE_CHAT),
        }),
      );
    } else s.removeItem(CLAVE_BORRADOR);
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
  return vigente(Number(hasta));
}

/**
 * El borrador guardado al terminar la sesión, si es del cliente de `etiqueta`; se lee una sola
 * vez. Lo que no tenga la forma esperada (dañado o puesto a mano) no se devuelve.
 */
export function tomarBorrador(etiqueta: string | null): string {
  const s = almacen();
  if (!s) return '';
  const guardado = s.getItem(CLAVE_BORRADOR);
  s.removeItem(CLAVE_BORRADOR);
  if (!guardado || !etiqueta) return '';
  try {
    const dato = JSON.parse(guardado) as { hasta?: unknown; etiqueta?: unknown; texto?: unknown };
    const { texto } = dato;
    const valido =
      typeof dato.hasta === 'string' &&
      vigente(Number(dato.hasta)) &&
      dato.etiqueta === etiqueta &&
      typeof texto === 'string' &&
      texto.length <= LARGO_MAXIMO_MENSAJE_CHAT &&
      !CONTROL.test(texto);
    return valido ? texto : '';
  } catch {
    return '';
  }
}

/** Dentro de la vigencia: ni vencido ni más allá de lo que se pudo haber guardado. */
function vigente(hasta: number): boolean {
  const ahora = Date.now();
  return Number.isFinite(hasta) && ahora <= hasta && hasta <= ahora + VIGENCIA_FIN_SESION_MS;
}

/** Al salir a propósito, o cuando la sesión no se creó en esta pestaña, no queda nada de antes. */
export function olvidarFinSesion(): void {
  const s = almacen();
  s?.removeItem(CLAVE_AVISO);
  s?.removeItem(CLAVE_BORRADOR);
}
