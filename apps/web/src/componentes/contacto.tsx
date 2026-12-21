'use client';

import { useAjustes } from '../lib/ajustes';
import { EnlaceHablarCon, EnlaceLlamar } from './asesores';
import { FOCO } from './ui';

const ENLACE = `inline-flex min-h-6 items-center rounded-sm text-marino underline underline-offset-2 hover:text-indigo-osc ${FOCO}`;

/**
 * Los asesores y el correo de comercial (Configuración, ADR-051), para hablar con una persona:
 * WhatsApp y llamada, sin mostrar los números.
 */
export function Contacto({ className = '' }: { className?: string }) {
  const { asesores, correo } = useAjustes().contacto;
  return (
    <div className={`flex flex-col gap-1 ${className}`}>
      <ul className="flex flex-wrap gap-x-5 gap-y-1">
        {asesores.map((asesor) => (
          <li key={asesor.telefono} className="flex flex-wrap items-center gap-x-2">
            <EnlaceHablarCon asesor={asesor} className={ENLACE} />
            <span aria-hidden="true">·</span>
            <EnlaceLlamar asesor={asesor} className={ENLACE} />
          </li>
        ))}
      </ul>
      <p>
        O escriba a{' '}
        <a className={`${ENLACE} whitespace-nowrap`} href={`mailto:${correo}`}>
          {correo}
        </a>
        .
      </p>
    </div>
  );
}
