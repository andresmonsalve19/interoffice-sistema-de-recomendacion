import Image from 'next/image';
import type { ReactNode } from 'react';

/**
 * Encabezado común de la web: el logo de Interoffice y, a la derecha, acciones opcionales. El
 * logo es provisional, tomado del catálogo en PDF, hasta que llegue el oficial (context/12 B80).
 */
export function Encabezado({
  children,
  ancho = 'max-w-5xl',
}: {
  children?: ReactNode;
  ancho?: string;
}) {
  return (
    <header className="border-b border-filete bg-white">
      <div className={`mx-auto flex ${ancho} items-center justify-between gap-4 px-4 py-3 sm:px-6`}>
        <Image
          src="/marca/logo-interoffice.webp"
          alt="Comercializadora Interoffice S.A.S."
          width={386}
          height={112}
          priority
          unoptimized
          className="h-10 w-auto sm:h-12"
        />
        {children}
      </div>
    </header>
  );
}
