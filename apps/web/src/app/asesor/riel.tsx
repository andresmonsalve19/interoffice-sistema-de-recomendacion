'use client';

import Image from 'next/image';
import { type ReactNode, useState } from 'react';
import { COOKIE_RIEL } from './preferencias';
import { HASH_VISTA, type Vista } from './vistas';

const BASE_ITEM =
  'flex items-center rounded-[12px] font-semibold text-[#d9daf0] hover:bg-indigo-osc hover:text-white focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-white aria-[current=page]:bg-indigo-osc aria-[current=page]:text-white aria-[current=page]:shadow-[inset_3px_0_0_white] aria-disabled:cursor-not-allowed';

function Icono({ d }: { d: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="size-6 shrink-0"
    >
      <path d={d} />
    </svg>
  );
}

export const ICONOS = {
  offi: 'M4 5h16v11H9l-5 4z',
  conversaciones: 'M4 4h16v13H9l-5 4zM8 9h8M8 13h5',
  cotizacion: 'M7 3h10v18l-5-3-5 3z',
  contacto:
    'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z',
  salir: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  nueva: 'M12 5v14M5 12h14',
} as const;

type PropsRiel = {
  /** La vista a la vista: su enlace lleva `aria-current`. */
  vista: Vista;
  /** Empieza una conversación nueva; sin sesión no se ofrece. */
  alNueva: ((evento: { detail: number }) => void) | null;
  alSalir: (evento: { currentTarget: HTMLElement }) => void;
  saliendo: boolean;
  /** Si la salida pide confirmar, el botón dice que abre la confirmación. */
  salirExpandido?: boolean | undefined;
  /** Lo que el servidor leyó de la cookie: el menú no cambia de ancho al hidratar. */
  inicialAbierto: boolean;
};

/**
 * El menú lateral índigo del escritorio (diseño aprobado, AsesorChat): «Nueva conversación» y
 * las vistas Offi, Conversaciones y Contacto (enlaces con el hash, ADR-037), y Salir. Se abre y
 * se cierra con el botón de arriba; en el celular lo reemplaza la barra de abajo.
 */
export function Riel({
  vista,
  alNueva,
  alSalir,
  saliendo,
  salirExpandido,
  inicialAbierto,
}: PropsRiel) {
  const [abierto, setAbierto] = useState(inicialAbierto);

  function alternar() {
    const nuevo = !abierto;
    setAbierto(nuevo);
    // Solo la preferencia de diseño, sin datos de la persona; un año.
    document.cookie = `${COOKIE_RIEL}=${nuevo ? 'abierto' : 'cerrado'}; Path=/asesor; Max-Age=31536000; SameSite=Lax; Secure`;
  }

  const forma = abierto
    ? 'min-h-12 w-full gap-3 px-3.5 text-[0.9375rem]'
    : 'min-h-14 w-[76px] flex-col justify-center gap-1 px-1 text-xs';
  const item = `${BASE_ITEM} ${forma}`;
  const actual = (v: Vista) => (vista === v ? ('page' as const) : undefined);

  return (
    <nav
      aria-label="Secciones"
      className={`sticky top-0 z-20 flex h-dvh shrink-0 flex-col gap-2.5 overflow-y-auto bg-indigo motion-safe:transition-[width] motion-safe:duration-200 max-lg:hidden ${
        abierto ? 'w-[220px] items-stretch p-3.5' : 'w-[88px] items-center px-1.5 py-[18px]'
      }`}
    >
      <div
        className={`mb-2 flex gap-2 ${abierto ? 'items-center justify-between' : 'flex-col items-center'}`}
      >
        <span
          className={`flex h-[60px] shrink-0 items-center justify-center overflow-hidden rounded-[14px] bg-white ${
            abierto ? 'px-3' : 'w-[60px]'
          }`}
        >
          {/* Cerrado solo cabe la marca (la I y el globo, el primer 35 % del logo). */}
          <span className={abierto ? 'contents' : 'w-[50px] overflow-hidden'}>
            <Image
              src="/marca/logo-interoffice.webp"
              alt="Interoffice"
              width={386}
              height={112}
              unoptimized
              className={`max-w-none ${abierto ? 'h-8 w-auto' : '-ml-0.5 h-[42px] w-[145px]'}`}
            />
          </span>
        </span>
        <button
          type="button"
          aria-expanded={abierto}
          aria-label="Menú lateral"
          onClick={alternar}
          className="flex size-11 items-center justify-center rounded-[10px] text-[#d9daf0] hover:bg-indigo-osc hover:text-white focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-white"
        >
          <Icono
            d={abierto ? 'M4 4h16v16H4zM9 4v16M16 9l-3 3 3 3' : 'M4 4h16v16H4zM9 4v16M13 9l3 3-3 3'}
          />
        </button>
      </div>
      {alNueva ? (
        // La acción principal del menú: blanca sobre el índigo, aparte de las secciones.
        <button
          type="button"
          onClick={alNueva}
          className={`mb-2 flex items-center justify-center rounded-[12px] bg-white font-semibold text-indigo shadow-[3px_3px_0_rgb(0_0_0/0.18)] hover:bg-lila focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-white ${
            // Abierto, centrado y en una línea (cabe con text-sm); con más espacio entre letras
            // (WCAG 1.4.12) pasa a dos líneas en lugar de salirse del botón.
            abierto
              ? 'min-h-12 w-full gap-2 px-2 text-center text-sm leading-tight text-balance'
              : forma
          }`}
        >
          <Icono d={ICONOS.nueva} />
          {abierto ? (
            'Nueva conversación'
          ) : (
            <span>
              Nueva<span className="sr-only"> conversación</span>
            </span>
          )}
        </button>
      ) : null}
      {/* Enlaces de la misma página: cambian la vista sin recargar (no se pierde la conversación). */}
      <a href={HASH_VISTA.chat} aria-current={actual('chat')} className={item}>
        <Icono d={ICONOS.offi} />
        Offi
      </a>
      <a href={HASH_VISTA.conversaciones} aria-current={actual('conversaciones')} className={item}>
        <Icono d={ICONOS.conversaciones} />
        {/* Cerrado, «Conversaciones» no cabe en 76 px. */}
        {abierto ? 'Conversaciones' : 'Historial'}
      </a>
      <a href={HASH_VISTA.contacto} aria-current={actual('contacto')} className={item}>
        <Icono d={ICONOS.contacto} />
        Contacto
      </a>
      <ItemSalir
        clase={`${item} mt-auto`}
        alSalir={alSalir}
        saliendo={saliendo}
        expandido={salirExpandido}
      >
        <Icono d={ICONOS.salir} />
      </ItemSalir>
    </nav>
  );
}

/** «Salir» del menú: el mismo en el escritorio y en la barra del celular. */
export function ItemSalir({
  clase,
  alSalir,
  saliendo,
  expandido,
  children,
}: {
  clase: string;
  alSalir: (evento: { currentTarget: HTMLElement }) => void;
  saliendo: boolean;
  expandido?: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-disabled={saliendo || undefined}
      aria-expanded={expandido}
      onClick={(e) => {
        if (!saliendo) alSalir(e);
      }}
      className={clase}
    >
      {children}
      {saliendo ? 'Saliendo…' : 'Salir'}
    </button>
  );
}

export { Icono };
