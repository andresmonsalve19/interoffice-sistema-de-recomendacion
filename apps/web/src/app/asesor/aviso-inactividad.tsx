'use client';

import { useEffect, useId, useRef } from 'react';
import { Boton } from '../../componentes/ui';

const HORA = new Intl.DateTimeFormat('es-CO', { hour: 'numeric', minute: '2-digit' });

/** «9:35 a. m.» sin partirse entre dos líneas. */
function hora(ms: number): string {
  return HORA.format(ms).replace(/\s/g, '\u00a0');
}

/**
 * Aviso antes de cerrar la sesión por inactividad (WCAG 2.2.1, ADR-037). Es un diálogo modal de
 * alerta: el foco va a «Seguir conectado» y Escape también sigue, porque cualquier respuesta dice
 * que la persona está ahí. Dice la hora del cierre y no una cuenta regresiva, que el lector de
 * pantalla leería sin parar.
 */
export function AvisoInactividad({
  cierre,
  ocupado,
  error,
  alSeguir,
}: {
  /** La hora del cierre (ms); `null` cierra el aviso. */
  cierre: number | null;
  ocupado: boolean;
  /** No se pudo confirmar la sesión (sin red, por ejemplo): se dice y se puede reintentar. */
  error: string | null;
  alSeguir: () => void;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const boton = useRef<HTMLButtonElement>(null);
  // Dónde estaba el foco: al seguir vuelve ahí (WCAG 2.4.3).
  const previo = useRef<HTMLElement | null>(null);
  const abierto = cierre !== null;
  const abiertoRef = useRef(abierto);
  const id = useId();

  useEffect(() => {
    abiertoRef.current = abierto;
    const d = dialogo.current;
    if (!d) return;
    if (abierto && !d.open) {
      previo.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      d.showModal();
      boton.current?.focus();
    } else if (!abierto && d.open) {
      d.close();
      const origen = previo.current;
      previo.current = null;
      if (origen?.isConnected) origen.focus();
    }
  }, [abierto]);

  return (
    <dialog
      ref={dialogo}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={`${id}-titulo`}
      aria-describedby={`${id}-texto`}
      onCancel={(evento) => {
        // Escape: se queda abierto mientras se confirma la sesión.
        evento.preventDefault();
        if (!ocupado) alSeguir();
      }}
      onClose={() => {
        // El navegador lo cerró por su cuenta (Escape repetido): cuenta como seguir.
        if (abiertoRef.current && !ocupado) alSeguir();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-tarjeta bg-white p-0 text-tinta shadow-tarjeta backdrop:bg-tinta/55"
    >
      <div className="flex flex-col gap-3 px-5 py-5">
        <h2 id={`${id}-titulo`} className="text-lg font-semibold">
          Su sesión se cerrará pronto
        </h2>
        <p id={`${id}-texto`} className="text-base">
          {cierre === null
            ? null
            : `Lleva un rato sin usar el asesor. Por seguridad, la sesión se cerrará a las ${hora(cierre)} si no la usa.`}
        </p>
        {/* Siempre montado, para que el lector anuncie el error al aparecer. */}
        <p role="alert" className="text-sm text-error-texto empty:hidden">
          {error}
        </p>
        <div className="flex justify-end pt-1">
          <Boton
            ref={boton}
            variante="principal"
            ocupado={ocupado}
            textoOcupado="Confirmando…"
            onClick={alSeguir}
          >
            Seguir conectado
          </Boton>
        </div>
      </div>
    </dialog>
  );
}
