'use client';

import { CORREO_COMERCIAL, enlaceTelefono, TELEFONOS_COMERCIAL } from '@interoffice/shared';
import { useId } from 'react';
import { Boton, FOCO } from '../../componentes/ui';

const ENLACE = `rounded-sm font-semibold whitespace-nowrap text-marino underline underline-offset-2 hover:text-indigo ${FOCO}`;

/** Los teléfonos (también WhatsApp, context/01) y el correo de comercial, como en el diseño. */
function Datos({ idTitulo }: { idTitulo: string }) {
  return (
    <>
      <p id={idTitulo} className="font-titulo text-base font-bold text-indigo">
        Hablar con una persona del equipo comercial
      </p>
      <p className="text-sm">
        Teléfonos y WhatsApp:{' '}
        {TELEFONOS_COMERCIAL.map((telefono, i) => (
          <span key={telefono}>
            {i > 0 ? (
              <>
                <span aria-hidden="true"> · </span>
                <span className="sr-only"> o </span>
              </>
            ) : null}
            <a className={ENLACE} href={enlaceTelefono(telefono)}>
              {telefono}
            </a>
          </span>
        ))}
      </p>
      <p className="text-sm">
        Correo:{' '}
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
 */
export function TarjetaContacto({ id }: { id: string }) {
  const titulo = useId();
  return (
    <section
      id={id}
      aria-labelledby={titulo}
      className="flex flex-col gap-2 rounded-tarjeta border border-filete bg-white p-4 text-tinta shadow-[4px_4px_0_rgb(0_53_122/0.16)]"
    >
      <Datos idTitulo={titulo} />
    </section>
  );
}

/**
 * «Contacto» en el celular (diseño ChatCel): una hoja fija sobre el menú de abajo, con
 * «Cerrar». No es modal: el chat sigue a la vista y se puede usar.
 */
export function HojaContacto({ id, alCerrar }: { id: string; alCerrar: () => void }) {
  const titulo = useId();
  return (
    <section
      id={id}
      aria-labelledby={titulo}
      className="flex flex-col gap-2 border-t-2 border-indigo bg-white px-[18px] pt-[18px] pb-3 text-tinta shadow-[0_-8px_24px_rgb(27_31_59/0.18)]"
    >
      <Datos idTitulo={titulo} />
      <div className="pt-1">
        <Boton variante="suave" onClick={alCerrar}>
          Cerrar
        </Boton>
      </div>
    </section>
  );
}
