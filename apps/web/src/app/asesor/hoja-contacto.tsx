'use client';

import { CORREO_COMERCIAL, enlaceTelefono, TELEFONOS_COMERCIAL } from '@interoffice/shared';
import { useEffect, useId, useRef } from 'react';
import { Boton, FOCO } from '../../componentes/ui';

// Al menos 44 px de alto: se tocan con el dedo (WCAG 2.5.8 con holgura).
const ENLACE = `inline-flex min-h-11 items-center rounded-sm font-semibold whitespace-nowrap text-marino underline underline-offset-2 hover:text-indigo ${FOCO}`;

type Nivel = 'h2' | 'h3';

/** Los teléfonos (también WhatsApp, context/01) y el correo de comercial, como en el diseño. */
function Datos({ idTitulo, nivel }: { idTitulo: string; nivel: Nivel }) {
  const Titulo = nivel;
  return (
    <>
      <Titulo id={idTitulo} className="font-titulo text-base font-bold text-indigo">
        Hablar con una persona del equipo comercial
      </Titulo>
      <p className="flex flex-wrap items-center gap-x-1 text-sm">
        <span>Teléfonos y WhatsApp:</span>
        {TELEFONOS_COMERCIAL.map((telefono, i) => (
          <span key={telefono} className="inline-flex items-center gap-x-1">
            {i > 0 ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="sr-only"> o </span>
              </>
            ) : null}
            <a className={ENLACE} href={enlaceTelefono(telefono)}>
              {telefono}
            </a>
          </span>
        ))}
      </p>
      <p className="flex flex-wrap items-center gap-x-1 text-sm">
        <span>Correo:</span>
        <a className={`${ENLACE} break-all whitespace-normal`} href={`mailto:${CORREO_COMERCIAL}`}>
          {CORREO_COMERCIAL}
        </a>
      </p>
    </>
  );
}

/**
 * «Hablar con un asesor» en el escritorio (diseño AsesorChat): una tarjeta en «Mi cotización»,
 * debajo del botón que la abre y la cierra. No es un diálogo: no tapa el chat ni atrapa el foco.
 * Al abrirse se desplaza a la vista: desde el menú lateral podía quedar fuera de la pantalla.
 */
export function TarjetaContacto({ id, nivel = 'h3' }: { id: string; nivel?: Nivel }) {
  const titulo = useId();
  const caja = useRef<HTMLElement>(null);
  useEffect(() => {
    caja.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  return (
    <section
      ref={caja}
      id={id}
      aria-labelledby={titulo}
      className="flex flex-col gap-2 rounded-tarjeta border border-filete bg-white p-4 text-tinta shadow-[4px_4px_0_rgb(0_53_122/0.16)]"
    >
      <Datos idTitulo={titulo} nivel={nivel} />
    </section>
  );
}

/**
 * «Contacto» en el celular (diseño ChatCel): una hoja sobre el menú de abajo, con «Cerrar».
 * Va en el flujo, debajo del campo del mensaje: no lo tapa, y Escape también la cierra.
 */
export function HojaContacto({ id, alCerrar }: { id: string; alCerrar: () => void }) {
  const titulo = useId();
  return (
    <section
      id={id}
      aria-labelledby={titulo}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          alCerrar();
        }
      }}
      className="flex flex-col gap-1 border-t-2 border-indigo bg-white px-[18px] pt-4 pb-3 text-tinta shadow-[0_-8px_24px_rgb(27_31_59/0.12)]"
    >
      <Datos idTitulo={titulo} nivel="h2" />
      <div className="pt-1">
        <Boton variante="suave" onClick={alCerrar}>
          Cerrar
        </Boton>
      </div>
    </section>
  );
}
