import type { Metadata } from 'next';
import Image from 'next/image';
import { Restablecer } from './restablecer';

export const metadata: Metadata = {
  title: 'Cree una contraseña nueva · Asesor Interoffice',
  // El enlace es personal: la página no se indexa.
  robots: { index: false, follow: false },
};

/**
 * Adonde lleva el enlace del correo para cambiar la contraseña (ADR-038). El token va después
 * del `#`: el navegador no lo manda al servidor ni en el Referer; la página lo lee y lo borra
 * de la barra de direcciones.
 */
export default function PaginaRestablecer() {
  return (
    // tabIndex -1: el enlace «Saltar al contenido» deja el foco aquí.
    <main
      id="contenido"
      tabIndex={-1}
      className="flex w-full flex-1 flex-col items-center bg-sol px-5 py-6 focus:outline-none sm:px-8 sm:py-10 lg:pt-[10vh]"
    >
      <div className="flex w-full max-w-[440px] flex-col gap-6 lg:max-w-[520px]">
        <Image
          src="/marca/logo-interoffice.webp"
          alt="Interoffice"
          width={386}
          height={112}
          priority
          unoptimized
          className="h-[46px] w-auto self-start lg:h-14"
        />
        <Restablecer />
      </div>
    </main>
  );
}
