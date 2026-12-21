import { useSyncExternalStore } from 'react';

/** Lo que dice el navegador del equipo; `maxTouchPoints` descubre un iPad, que se hace pasar por Mac. */
export interface Equipo {
  userAgent: string;
  maxTouchPoints: number;
  userAgentData?: { mobile?: boolean };
}

/**
 * ¿Es un celular o una tableta? Decide si un enlace de WhatsApp abre la aplicación o WhatsApp Web.
 * No mira si la pantalla es táctil: un computador con pantalla táctil usa WhatsApp Web.
 */
export function esCelular({ userAgent, maxTouchPoints, userAgentData }: Equipo): boolean {
  if (userAgentData?.mobile) return true;
  if (/Android|iPhone|iPad|iPod/i.test(userAgent)) return true;
  return /Macintosh/i.test(userAgent) && maxTouchPoints > 1;
}

const sinCambios = () => () => undefined;

/** En el HTML del servidor, un computador. */
export function useCelular(): boolean {
  return useSyncExternalStore(
    sinCambios,
    () => esCelular(navigator as Navigator & Equipo),
    () => false,
  );
}
