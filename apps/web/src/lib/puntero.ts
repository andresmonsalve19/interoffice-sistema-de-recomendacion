import { useSyncExternalStore } from 'react';

/** El puntero principal es el dedo: un celular o una tableta, no un computador táctil. */
const PUNTERO_TACTIL = '(pointer: coarse)';

const esTactil = () =>
  typeof window.matchMedia === 'function' && window.matchMedia(PUNTERO_TACTIL).matches;

const suscribirPuntero = (avisar: () => void) => {
  if (typeof window.matchMedia !== 'function') return () => undefined;
  const consulta = window.matchMedia(PUNTERO_TACTIL);
  consulta.addEventListener('change', avisar);
  return () => consulta.removeEventListener('change', avisar);
};

/** ¿Se usa con el dedo? En el HTML del servidor, no. */
export function useTactil(): boolean {
  return useSyncExternalStore(suscribirPuntero, esTactil, () => false);
}
