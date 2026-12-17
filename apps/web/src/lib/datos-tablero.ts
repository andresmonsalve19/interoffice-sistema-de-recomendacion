import { pedirApi } from './api';

/**
 * Lo que la web avisa para el tablero del panel (docs/11 etapa 8, ADR-043). Nada de esto puede
 * estorbarle al cliente: si falla, se calla.
 */

/** Marca de la pestaña: una visita por pestaña abierta (decisión del usuario, B94 punto 19). */
export const MARCA_VISITA = 'interoffice.visita';

/**
 * Cuenta una visita a la entrada, una sola vez por pestaña: el navegador lo recuerda en
 * `sessionStorage` (no es una cookie ni sale del equipo), así que recargar no suma. Sin
 * `sessionStorage` (modo privado estricto) no se cuenta: mejor de menos que doble.
 */
export function contarVisita(almacen: Pick<Storage, 'getItem' | 'setItem'> | null = guardado()) {
  if (!almacen) return;
  try {
    if (almacen.getItem(MARCA_VISITA)) return;
    almacen.setItem(MARCA_VISITA, '1');
  } catch {
    return;
  }
  void pedirApi('visita', { metodo: 'POST' }).catch(() => undefined);
}

/** El clic en «Hablar con un asesor»: la API pone el valor del carrito de la sesión. */
export function avisarContacto() {
  void pedirApi('contacto', { metodo: 'POST' }).catch(() => undefined);
}

function guardado(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}
