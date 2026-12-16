'use client';

import Link from 'next/link';
import type { ComponentProps } from 'react';

const CLASES =
  'group inline-flex min-h-[52px] items-center gap-3 rounded-full border-[1.5px] border-[#D9D0BC] bg-white py-1.5 pr-5 pl-1.5 text-base leading-tight font-bold text-indigo shadow-[0_1px_2px_rgb(27_31_59/0.06)] transition-[background-color,border-color,box-shadow] hover:border-indigo hover:bg-lila hover:shadow-[0_4px_14px_rgb(45_49_140/0.14)] focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-indigo motion-reduce:transition-none aria-disabled:cursor-not-allowed aria-disabled:opacity-60';

function Contenido({ destino }: { destino: string }) {
  return (
    <>
      <span
        aria-hidden="true"
        className="grid size-10 flex-none place-items-center rounded-full bg-indigo transition-[transform,background-color] duration-200 ease-out group-hover:-translate-x-[3px] group-hover:bg-indigo-osc motion-reduce:transition-none"
      >
        <svg
          viewBox="0 0 24 24"
          className="size-[22px]"
          fill="none"
          stroke="#fff"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M19 12H5" />
          <path d="M11 6l-6 6 6 6" />
        </svg>
      </span>
      <span className="flex flex-col gap-px text-left">
        <small className="text-xs font-semibold tracking-[0.01em] text-suave">Volver a</small>
        {destino}
      </span>
    </>
  );
}

/** Diseño `.regreso`: la píldora «Volver a …» de las fichas y del segundo paso del ingreso. */
export function EnlaceRegreso({ href, destino }: { href: string; destino: string }) {
  return (
    <Link href={href} className={`${CLASES} self-start`}>
      <Contenido destino={destino} />
    </Link>
  );
}

export function BotonRegreso({
  destino,
  className = '',
  ...props
}: Omit<ComponentProps<'button'>, 'children'> & { destino: string }) {
  return (
    <button type="button" className={`${CLASES} ${className}`} {...props}>
      <Contenido destino={destino} />
    </button>
  );
}
