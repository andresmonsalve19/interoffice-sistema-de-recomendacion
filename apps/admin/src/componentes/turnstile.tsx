'use client';

import { useEffect, useRef } from 'react';
import { ORIGEN_TURNSTILE } from '../lib/csp';

/** Lo que usamos de la API del widget (https://developers.cloudflare.com/turnstile/). */
interface ApiTurnstile {
  render(
    contenedor: HTMLElement,
    opciones: {
      sitekey: string;
      action: string;
      language: string;
      theme: 'light';
      callback: (token: string) => void;
      'expired-callback': () => void;
      'error-callback': () => void;
    },
  ): string;
  reset(widget: string): void;
  remove(widget: string): void;
}

declare global {
  interface Window {
    turnstile?: ApiTurnstile;
  }
}

const URL_SCRIPT = `${ORIGEN_TURNSTILE}/turnstile/v0/api.js?render=explicit`;
let cargando: Promise<ApiTurnstile> | null = null;

/**
 * Carga el script una sola vez. Lo inserta el propio paquete del panel, que lleva el nonce: la
 * CSP lo permite por `strict-dynamic` (docs/03 §17).
 */
function cargarTurnstile(): Promise<ApiTurnstile> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  cargando ??= new Promise<ApiTurnstile>((resolver, rechazar) => {
    const script = document.createElement('script');
    script.src = URL_SCRIPT;
    script.async = true;
    script.onload = () => {
      if (window.turnstile) resolver(window.turnstile);
      else rechazar(new Error('Turnstile no quedó disponible'));
    };
    script.onerror = () => {
      cargando = null;
      script.remove();
      rechazar(new Error('No se pudo cargar Turnstile'));
    };
    document.head.appendChild(script);
  });
  return cargando;
}

interface Props {
  claveSitio: string;
  /** Acción declarada: la API la exige (`admin-login`). */
  accion: string;
  /** Token nuevo, o `null` si venció, falló o se reinició. */
  alCambiar: (token: string | null) => void;
  /** Se llama si el script no carga (red o bloqueador). */
  alFallarCarga: () => void;
  /** Cambiarlo reinicia el widget: cada token sirve una sola vez. */
  reinicio: number;
}

/** Widget de Cloudflare Turnstile del login del panel. */
export function Turnstile({ claveSitio, accion, alCambiar, alFallarCarga, reinicio }: Props) {
  const contenedor = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const api = useRef<ApiTurnstile | null>(null);
  const alCambiarRef = useRef(alCambiar);
  const alFallarRef = useRef(alFallarCarga);

  useEffect(() => {
    alCambiarRef.current = alCambiar;
    alFallarRef.current = alFallarCarga;
  });

  useEffect(() => {
    let vivo = true;
    cargarTurnstile()
      .then((turnstile) => {
        if (!vivo || !contenedor.current) return;
        api.current = turnstile;
        widget.current = turnstile.render(contenedor.current, {
          sitekey: claveSitio,
          action: accion,
          language: 'es',
          theme: 'light',
          callback: (token) => alCambiarRef.current(token),
          'expired-callback': () => alCambiarRef.current(null),
          'error-callback': () => alCambiarRef.current(null),
        });
      })
      .catch(() => {
        if (vivo) alFallarRef.current();
      });
    return () => {
      vivo = false;
      if (api.current && widget.current) api.current.remove(widget.current);
      widget.current = null;
    };
  }, [claveSitio, accion]);

  useEffect(() => {
    if (reinicio === 0 || !api.current || !widget.current) return;
    alCambiarRef.current(null);
    api.current.reset(widget.current);
  }, [reinicio]);

  return <div ref={contenedor} className="min-h-[65px]" />;
}
