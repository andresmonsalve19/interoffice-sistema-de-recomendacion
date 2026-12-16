'use client';

import { useEffect, useRef, useState } from 'react';
import { Boton, RegionMensaje } from './ui';

export type TipoAviso = 'inactividad' | 'tope';

interface Props {
  aviso: { tipo: TipoAviso; hasta: number } | null;
  /** Renueva la sesión (`GET auth/sesion`); lanza un error si no pudo. */
  alSeguir: () => Promise<void>;
  alSalir: () => void;
  /** Cierra el aviso del tope: no se puede extender. */
  alEnterarse: () => void;
}

const HORA = new Intl.DateTimeFormat('es-CO', { hour: 'numeric', minute: '2-digit' });

/**
 * Aviso de que la sesión está por cerrarse (WCAG 2.2.1: avisar y dejar extender). `<dialog>`
 * modal nativo: atrapa el foco y lo devuelve al cerrar. Da la hora y no una cuenta regresiva,
 * para que el lector de pantalla no la anuncie cada segundo.
 */
export function AvisoSesion({ aviso, alSeguir, alSalir, alEnterarse }: Props) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const [siguiendo, setSiguiendo] = useState(false);
  const siguiendoRef = useRef(false);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const abierto = aviso !== null;

  useEffect(() => {
    const elemento = dialogo.current;
    if (!elemento) return;
    if (abierto && !elemento.open) {
      setMensaje(null);
      elemento.showModal();
    } else if (!abierto && elemento.open) {
      elemento.close();
    }
  }, [abierto]);

  async function seguir() {
    if (siguiendoRef.current) return;
    siguiendoRef.current = true;
    setSiguiendo(true);
    setMensaje(null);
    try {
      await alSeguir();
    } catch {
      setMensaje('No se pudo renovar la sesión. Revise la conexión e intente de nuevo.');
    } finally {
      siguiendoRef.current = false;
      setSiguiendo(false);
    }
  }

  const hora = aviso ? HORA.format(aviso.hasta) : '';
  const esTope = aviso?.tipo === 'tope';

  return (
    <dialog
      ref={dialogo}
      aria-labelledby="titulo-aviso-sesion"
      aria-describedby="descripcion-aviso-sesion"
      onCancel={(evento) => {
        // Escape no cierra un aviso de inactividad: la persona debe elegir.
        evento.preventDefault();
        if (esTope) alEnterarse();
      }}
      className="m-auto max-h-[calc(100dvh-64px)] w-[min(100%-2.5rem,480px)] animate-[m-caja_.22s_cubic-bezier(.2,.8,.2,1)] rounded-dialogo border-0 bg-white p-0 text-tinta shadow-dialogo backdrop:bg-tinta/48 backdrop:backdrop-blur-[3px] motion-reduce:animate-none"
    >
      <div className="flex flex-col gap-3 px-[26px] pt-7 pb-[22px]">
        <h2 id="titulo-aviso-sesion" className="text-xl leading-snug font-bold text-tinta">
          {esTope ? 'La sesión está por vencer' : '¿Sigue ahí?'}
        </h2>
        <p id="descripcion-aviso-sesion" className="text-suave">
          {esTope
            ? `Por seguridad, la sesión dura 8 horas como máximo y vence a las ${hora}. Guarde lo que esté haciendo; después tendrá que ingresar de nuevo.`
            : `Por inactividad, la sesión se cerrará a las ${hora}.`}
        </p>
        <RegionMensaje mensaje={mensaje} />
        <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {esTope ? (
            <Boton onClick={alEnterarse} autoFocus>
              Entendido
            </Boton>
          ) : (
            <>
              <Boton variante="secundario" onClick={alSalir}>
                Salir
              </Boton>
              <Boton
                onClick={() => void seguir()}
                ocupado={siguiendo}
                textoOcupado="Renovando…"
                autoFocus
              >
                Seguir en el panel
              </Boton>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
