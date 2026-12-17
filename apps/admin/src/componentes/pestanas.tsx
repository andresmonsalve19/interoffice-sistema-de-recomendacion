'use client';

import { type KeyboardEvent, type ReactNode, useId, useRef } from 'react';
import { FOCO } from './ui';

/**
 * Pestañas del diseño (`.tabs`): botones con `role="tab"` sobre un filete de 2 px; la elegida en
 * índigo con su raya de 3 px. Las flechas, Inicio y Fin pasan de una a otra (patrón de ARIA con
 * activación automática). Solo se monta el panel de la elegida.
 */
export function Pestanas<Clave extends string>({
  etiqueta,
  pestanas,
  actual,
  alCambiar,
  children,
}: {
  /** El `aria-label` de la lista («Secciones de mi cuenta»). */
  etiqueta: string;
  pestanas: readonly (readonly [Clave, string])[];
  actual: Clave;
  alCambiar: (clave: Clave) => void;
  /** El contenido del panel de la pestaña elegida. */
  children: ReactNode;
}) {
  const id = useId();
  const botones = useRef<(HTMLButtonElement | null)[]>([]);

  function alTecla(evento: KeyboardEvent<HTMLDivElement>) {
    // Alt+← es «Atrás» del navegador: con modificadores, la tecla no es de las pestañas.
    if (evento.altKey || evento.ctrlKey || evento.metaKey) return;
    const indice = pestanas.findIndex(([clave]) => clave === actual);
    const ultimo = pestanas.length - 1;
    const destino =
      evento.key === 'ArrowRight'
        ? indice === ultimo
          ? 0
          : indice + 1
        : evento.key === 'ArrowLeft'
          ? indice === 0
            ? ultimo
            : indice - 1
          : evento.key === 'Home'
            ? 0
            : evento.key === 'End'
              ? ultimo
              : null;
    if (destino === null) return;
    evento.preventDefault();
    alCambiar(pestanas[destino]![0]);
    botones.current[destino]?.focus();
  }

  return (
    <>
      <div
        role="tablist"
        aria-label={etiqueta}
        onKeyDown={alTecla}
        className="flex flex-wrap gap-1 border-b-2 border-filete"
      >
        {pestanas.map(([clave, nombre], indice) => {
          const elegida = clave === actual;
          return (
            <button
              key={clave}
              ref={(boton) => {
                botones.current[indice] = boton;
              }}
              id={`${id}-pestana-${clave}`}
              type="button"
              role="tab"
              aria-selected={elegida}
              aria-controls={`${id}-panel`}
              tabIndex={elegida ? 0 : -1}
              onClick={() => alCambiar(clave)}
              className={`-mb-0.5 inline-flex min-h-11 cursor-pointer items-center border-b-[3px] px-[18px] py-3 font-semibold focus-visible:rounded-md focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-indigo ${
                elegida
                  ? 'border-indigo text-indigo'
                  : 'border-transparent text-suave hover:text-tinta'
              }`}
            >
              {nombre}
            </button>
          );
        })}
      </div>
      <div
        id={`${id}-panel`}
        role="tabpanel"
        aria-labelledby={`${id}-pestana-${actual}`}
        className={`flex min-w-0 flex-col gap-[18px] rounded-md ${FOCO}`}
      >
        {children}
      </div>
    </>
  );
}
