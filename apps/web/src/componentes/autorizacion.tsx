'use client';

import Link from 'next/link';
import { AUTORIZACION_DATOS } from '../lib/textos';
import { FOCO } from './ui';

/**
 * El texto completo de la autorización de datos, plegado debajo de su casilla: se lee sin salir
 * del formulario. Lleva el enlace a la política de tratamiento de datos.
 */
export function TextoAutorizacion({ abierto = false }: { abierto?: boolean }) {
  return (
    <details open={abierto} className="pl-14 text-sm text-tinta">
      <summary
        className={`inline-flex min-h-11 cursor-pointer items-center font-semibold text-accion-osc underline underline-offset-2 ${FOCO}`}
      >
        Leer la autorización completa
      </summary>
      <div className="mt-2 flex max-h-80 flex-col gap-2 overflow-y-auto rounded-lg border border-filete bg-white p-3">
        {AUTORIZACION_DATOS.parrafos.map((parrafo) => (
          <p key={parrafo.slice(0, 40)}>{parrafo}</p>
        ))}
        <p>
          <Link
            href={AUTORIZACION_DATOS.rutaPolitica}
            target="_blank"
            className={`font-semibold text-accion-osc underline underline-offset-2 ${FOCO}`}
          >
            Política de tratamiento de datos
            <span className="sr-only"> (se abre en otra pestaña)</span>
          </Link>
        </p>
      </div>
    </details>
  );
}
