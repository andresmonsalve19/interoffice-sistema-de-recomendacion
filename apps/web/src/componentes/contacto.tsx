'use client';

import { enlaceTelefono } from '@interoffice/shared';
import { useAjustes } from '../lib/ajustes';
import { FOCO } from './ui';

const ENLACE = `rounded-sm whitespace-nowrap text-marino underline underline-offset-2 hover:text-indigo-osc ${FOCO}`;

/** Teléfonos y correo de comercial (Configuración, ADR-042), para hablar con una persona. */
export function Contacto({ className = '' }: { className?: string }) {
  const { telefonos, correo } = useAjustes().contacto;
  return (
    <p className={className}>
      Llame al{' '}
      {telefonos.map((telefono, i) => (
        <span key={telefono}>
          {i > 0 ? ' o al ' : null}
          <a className={ENLACE} href={enlaceTelefono(telefono)}>
            {telefono}
          </a>
        </span>
      ))}
      , o escriba a{' '}
      <a className={ENLACE} href={`mailto:${correo}`}>
        {correo}
      </a>
      .
    </p>
  );
}
