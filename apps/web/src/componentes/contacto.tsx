import { CORREO_COMERCIAL, enlaceTelefono, TELEFONOS_COMERCIAL } from '@interoffice/shared';
import { FOCO } from './ui';

const ENLACE = `rounded-sm whitespace-nowrap text-marino underline underline-offset-2 hover:text-indigo-osc ${FOCO}`;

/** Teléfonos y correo de comercial (context/01), para hablar con una persona. */
export function Contacto({ className = '' }: { className?: string }) {
  return (
    <p className={className}>
      Llame al{' '}
      {TELEFONOS_COMERCIAL.map((telefono, i) => (
        <span key={telefono}>
          {i > 0 ? ' o al ' : null}
          <a className={ENLACE} href={enlaceTelefono(telefono)}>
            {telefono}
          </a>
        </span>
      ))}
      , o escriba a{' '}
      <a className={ENLACE} href={`mailto:${CORREO_COMERCIAL}`}>
        {CORREO_COMERCIAL}
      </a>
      .
    </p>
  );
}
