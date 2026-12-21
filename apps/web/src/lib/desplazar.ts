/**
 * Deja un elemento a la vista moviendo solo la caja que lo contiene («Mi cotización»), nunca la
 * página: abrir algo al lado no puede mover el chat (pedido del usuario, 2026-12-21). Sin una caja
 * con desplazamiento propio, no mueve nada.
 */
export function mostrarEnSuCaja(elemento: HTMLElement | null, donde: 'arriba' | 'cerca'): void {
  if (!elemento) return;
  for (let caja = elemento.parentElement; caja; caja = caja.parentElement) {
    if (caja === document.body || caja === document.documentElement) return;
    const { overflowY } = getComputedStyle(caja);
    const desplaza = overflowY === 'auto' || overflowY === 'scroll';
    if (!desplaza || caja.scrollHeight <= caja.clientHeight) continue;
    const de = caja.getBoundingClientRect();
    const el = elemento.getBoundingClientRect();
    if (donde === 'arriba' || el.top < de.top) caja.scrollTop += el.top - de.top;
    // Si no cabe entero, manda su comienzo.
    else if (el.bottom > de.bottom)
      caja.scrollTop += Math.min(el.bottom - de.bottom, el.top - de.top);
    return;
  }
}
