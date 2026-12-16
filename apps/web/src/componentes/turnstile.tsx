'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ORIGEN_TURNSTILE } from '../lib/csp';

type Tamano = 'normal' | 'compact';

/** Lo que usamos de la API del widget (https://developers.cloudflare.com/turnstile/). */
interface ApiTurnstile {
  render(
    contenedor: HTMLElement,
    opciones: {
      sitekey: string;
      action: string;
      language: string;
      theme: 'light';
      size: Tamano;
      appearance: 'always' | 'interaction-only';
      callback: (token: string) => void;
      'expired-callback': () => void;
      'timeout-callback': () => void;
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
 * Carga el script una sola vez. Lo inserta el propio paquete de la web, que lleva el nonce: la
 * CSP lo permite por `strict-dynamic` (docs/03 §28).
 */
function cargarTurnstile(): Promise<ApiTurnstile> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  cargando ??= new Promise<ApiTurnstile>((resolver, rechazar) => {
    const script = document.createElement('script');
    script.src = URL_SCRIPT;
    script.async = true;
    script.onload = () => {
      if (window.turnstile) resolver(window.turnstile);
      else {
        // Sin esto, la promesa rechazada quedaría guardada hasta recargar la página.
        cargando = null;
        script.remove();
        rechazar(new Error('Turnstile no quedó disponible'));
      }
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

/**
 * Las acciones que la API acepta de la web (ADR-036: entrar y crear la contraseña son
 * `contrasena`; pedir el enlace para cambiarla, `recuperar`, ADR-038).
 */
export type AccionTurnstile = 'identificar' | 'contrasena' | 'registro' | 'recuperar';

export type EstadoTurnstile = 'pendiente' | 'listo' | 'vencido' | 'error' | 'sin_cargar';

/** Ancho mínimo del widget normal (300 px); en pantallas más angostas se usa el compacto. */
const ANCHO_NORMAL = 300;

interface Props {
  claveSitio: string;
  /** Acción declarada: la API la exige. */
  accion: AccionTurnstile;
  /** Token nuevo, o `null` si venció, falló, se reinició o el widget no está. */
  alCambiar: (token: string | null) => void;
  /** Para explicarle a la persona en qué va la verificación. */
  alEstado: (estado: EstadoTurnstile) => void;
  /** Cambiarlo reinicia el widget: cada token sirve una sola vez. */
  reinicio: number;
}

/** Widget de Cloudflare Turnstile de la entrada y el registro del cliente. */
export function Turnstile({ claveSitio, accion, alCambiar, alEstado, reinicio }: Props) {
  const contenedor = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const api = useRef<ApiTurnstile | null>(null);
  const alCambiarRef = useRef(alCambiar);
  const alEstadoRef = useRef(alEstado);
  const [tamano, setTamano] = useState<Tamano | null>(null);

  // El tamaño se decide al montar, antes de pintar: el espacio reservado ya es el del widget y
  // la página no salta cuando llega el script (CLS).
  useLayoutEffect(() => {
    const ancho = contenedor.current?.clientWidth ?? ANCHO_NORMAL;
    setTamano(ancho < ANCHO_NORMAL ? 'compact' : 'normal');
  }, []);

  useEffect(() => {
    alCambiarRef.current = alCambiar;
    alEstadoRef.current = alEstado;
  });

  useEffect(() => {
    if (!tamano) return;
    let vivo = true;
    // Un token de un widget anterior no sirve: arranca sin token.
    alCambiarRef.current(null);
    alEstadoRef.current('pendiente');
    cargarTurnstile()
      .then((turnstile) => {
        const elemento = contenedor.current;
        if (!vivo || !elemento) return;
        api.current = turnstile;
        widget.current = turnstile.render(elemento, {
          sitekey: claveSitio,
          action: accion,
          language: 'es',
          theme: 'light',
          size: tamano,
          // Como en el diseño aprobado: el widget solo aparece si Cloudflare le pide algo a la
          // persona; el resto del tiempo el estado se ve en el recuadro de la verificación.
          appearance: 'interaction-only',
          callback: (token) => {
            alCambiarRef.current(token);
            alEstadoRef.current('listo');
          },
          'expired-callback': () => {
            alCambiarRef.current(null);
            alEstadoRef.current('vencido');
          },
          'timeout-callback': () => {
            alCambiarRef.current(null);
            alEstadoRef.current('vencido');
          },
          'error-callback': () => {
            alCambiarRef.current(null);
            alEstadoRef.current('error');
          },
        });
      })
      .catch(() => {
        if (vivo) alEstadoRef.current('sin_cargar');
      });
    return () => {
      vivo = false;
      if (api.current && widget.current) api.current.remove(widget.current);
      widget.current = null;
      alCambiarRef.current(null);
    };
  }, [claveSitio, accion, tamano]);

  useEffect(() => {
    if (reinicio === 0 || !api.current || !widget.current) return;
    alCambiarRef.current(null);
    alEstadoRef.current('pendiente');
    api.current.reset(widget.current);
  }, [reinicio]);

  // Sin alto reservado: casi nunca se muestra. Si Cloudflare pide un desafío, aparece aquí.
  return <div ref={contenedor} className="w-full" />;
}
