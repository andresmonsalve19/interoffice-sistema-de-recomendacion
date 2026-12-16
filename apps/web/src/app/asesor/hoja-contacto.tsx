'use client';

import { useEffect, useId, useRef } from 'react';
import { CORREO_COMERCIAL, enlaceTelefono, TELEFONOS_COMERCIAL } from '@interoffice/shared';
import { Boton, FOCO } from '../../componentes/ui';

// Acciones de ancho completo: en esta hoja llamar o escribir es lo único que se hace.
const ACCION = `flex min-h-12 items-center rounded-boton border-[1.5px] border-filete px-4 font-semibold text-marino hover:bg-lila ${FOCO}`;

/**
 * «Hablar con un asesor»: los teléfonos y el correo de comercial en un `dialog` modal nativo
 * (atrapa el foco, cierra con Escape y devuelve el foco al botón que lo abrió). En el celular
 * sube desde abajo, como en el diseño aprobado (ChatCel); en el escritorio va al centro.
 */
export function HojaContacto({ abierta, alCerrar }: { abierta: boolean; alCerrar: () => void }) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const id = useId();

  useEffect(() => {
    const d = dialogo.current;
    if (!d) return;
    if (abierta && !d.open) d.showModal();
    if (!abierta && d.open) d.close();
  }, [abierta]);

  return (
    <dialog
      ref={dialogo}
      aria-labelledby={`${id}-titulo`}
      onClose={alCerrar}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-tarjeta bg-white p-0 text-tinta shadow-tarjeta backdrop:bg-tinta/55 max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none"
    >
      <div className="flex flex-col gap-3 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-6">
        <h2 id={`${id}-titulo`} className="text-lg font-bold text-indigo">
          Hablar con una persona del equipo comercial
        </h2>
        <ul className="flex flex-col gap-2">
          {TELEFONOS_COMERCIAL.map((telefono) => (
            <li key={telefono}>
              <a className={ACCION} href={enlaceTelefono(telefono)}>
                Llamar al {telefono}
              </a>
            </li>
          ))}
          <li>
            <a className={`${ACCION} break-all`} href={`mailto:${CORREO_COMERCIAL}`}>
              Escribir a {CORREO_COMERCIAL}
            </a>
          </li>
        </ul>
        <Boton variante="secundario" ancho onClick={() => dialogo.current?.close()}>
          Cerrar
        </Boton>
      </div>
    </dialog>
  );
}
