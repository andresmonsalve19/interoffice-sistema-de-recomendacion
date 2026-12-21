import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { Politica } from './politica';

export const metadata: Metadata = {
  title: 'Política de tratamiento de datos · Asesor Interoffice',
};

/**
 * Política de tratamiento de datos personales de Interoffice (Ley 1581 de 2012; Decreto 1377 de
 * 2013, hoy Decreto 1074 de 2015, art. 2.2.2.25.3.1). La enlaza la autorización de datos. El texto
 * y su versión se editan en el panel (ADR-051) y llegan de la API; el original está en
 * `@interoffice/shared` (`TEXTO_POLITICA_DATOS`).
 */
export default function PoliticaDeDatos() {
  return (
    // tabIndex -1: el enlace «Saltar al contenido» deja el foco aquí.
    <main
      id="contenido"
      tabIndex={-1}
      className="flex w-full flex-1 flex-col items-center bg-sol px-5 py-6 focus:outline-none sm:px-8 sm:py-10"
    >
      <article className="flex w-full max-w-[760px] flex-col gap-6 text-base text-pretty text-tinta">
        <Image
          src="/marca/logo-interoffice.webp"
          alt="Interoffice"
          width={386}
          height={112}
          priority
          unoptimized
          className="h-[46px] w-auto self-start"
        />
        <header className="flex flex-col gap-2">
          <h1 className="text-[1.75rem] leading-tight font-bold text-balance text-indigo sm:text-4xl">
            Política de tratamiento de datos personales
          </h1>
        </header>

        <Politica />

        <p>
          <Link href="/" className="font-semibold text-accion-osc underline underline-offset-2">
            Volver al asesor
          </Link>
        </p>
      </article>
    </main>
  );
}
