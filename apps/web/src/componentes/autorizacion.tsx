'use client';

import Link from 'next/link';
import type { EstadoTextos } from '../lib/textos-legales';
import { AUTORIZACION_DATOS } from '../lib/textos';
import { Boton, FOCO } from './ui';

/**
 * El texto completo de la autorización de datos, plegado debajo de su casilla: se lee sin salir
 * del formulario. Lleva el enlace a la política de tratamiento de datos.
 */
export function TextoAutorizacion({
  textos,
  alReintentar,
  abierto = false,
}: {
  textos: EstadoTextos;
  alReintentar: () => void;
  abierto?: boolean;
}) {
  if (textos.estado === 'error') {
    return (
      <div className="flex flex-col items-start gap-2 pl-14 text-sm text-tinta">
        <p role="alert" className="font-semibold text-error">
          No se pudo cargar el texto de la autorización. {textos.mensaje}
        </p>
        <Boton variante="secundario" onClick={alReintentar}>
          Intentar de nuevo
        </Boton>
      </div>
    );
  }
  return (
    <details open={abierto} className="pl-14 text-sm text-tinta">
      <summary
        className={`inline-flex min-h-11 cursor-pointer items-center font-semibold text-accion-osc underline underline-offset-2 ${FOCO}`}
      >
        Leer la autorización completa
      </summary>
      <div
        role="region"
        aria-label="Autorización de tratamiento de datos"
        // Se recorre también con el teclado.
        tabIndex={0}
        className={`mt-2 flex max-h-80 flex-col gap-2 overflow-y-auto rounded-lg border border-filete bg-white p-3 ${FOCO}`}
      >
        {textos.estado === 'cargando' ? (
          <p role="status" className="text-suave">
            Cargando el texto…
          </p>
        ) : (
          textos.textos.autorizacion.texto.split(/\n{2,}/).map((parrafo, i) => (
            <p key={i} className="whitespace-pre-line">
              {parrafo}
            </p>
          ))
        )}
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
