'use client';

import Image from 'next/image';
import { type ReactNode, useState } from 'react';
import { COOKIE_RIEL } from './preferencias';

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
  cotizacion: 'M7 3h10v18l-5-3-5 3z',
  contacto:
    'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z',
  salir: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
} as const;

type PropsRiel = {
  /** Abre o cierra «Hablar con un asesor» (la tarjeta va en «Mi cotización»). */
  alContacto: () => void;
  contactoAbierto: boolean;
  /** El id de la tarjeta de contacto que abre (aria-controls). */
  idContacto: string;
  alSalir: (evento: { currentTarget: HTMLElement }) => void;
  saliendo: boolean;
  /** Si la salida pide confirmar, el botón dice que abre la confirmación. */
  salirExpandido?: boolean | undefined;
  /** Lo que el servidor leyó de la cookie: el menú no cambia de ancho al hidratar. */
  inicialAbierto: boolean;
};

/**
 * El menú lateral índigo del escritorio (diseño aprobado, AsesorChat): Offi, Contacto y Salir.
 * Se abre y se cierra con el botón de arriba; en el celular lo reemplaza la barra de abajo.
 */
export function Riel({
  alContacto,
  contactoAbierto,
  idContacto,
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

  const item = `${BASE_ITEM} ${
    abierto
      ? 'min-h-12 w-full gap-3 px-3.5 text-[0.9375rem]'
      : 'min-h-14 w-[76px] flex-col justify-center gap-1 px-1 text-xs'
  }`;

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
      {/* Ya está en Offi: el enlace no recarga (perdería la conversación), solo lleva a ella. */}
      <a href="#contenido" aria-current="page" className={item}>
        <Icono d={ICONOS.offi} />
        Offi
      </a>
      <button
        type="button"
        aria-expanded={contactoAbierto}
        aria-controls={contactoAbierto ? idContacto : undefined}
        onClick={alContacto}
        className={item}
      >
        <Icono d={ICONOS.contacto} />
        Contacto
      </button>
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
