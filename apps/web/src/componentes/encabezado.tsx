import type { ReactNode } from 'react';

/** Encabezado común de la web: el nombre de la empresa y, a la derecha, acciones opcionales. */
export function Encabezado({ children }: { children?: ReactNode }) {
  return (
    <header className="border-b border-neutral-200 bg-white">
      <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-4 py-3">
        <p className="font-semibold text-neutral-900">
          Interoffice{' '}
          <span className="font-normal text-neutral-700">
            <span aria-hidden="true">·</span> Asesor
          </span>
        </p>
        {children}
      </div>
    </header>
  );
}
