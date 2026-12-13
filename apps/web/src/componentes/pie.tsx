import { CORREO_COMERCIAL, enlaceTelefono, TELEFONOS_COMERCIAL } from '@interoffice/shared';

const ENLACE =
  'inline-flex min-h-11 items-center text-sky-800 underline underline-offset-2 hover:text-sky-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700';

/**
 * Pie común: el contacto de comercial (context/01), para quien prefiera hablar con una persona
 * o no pueda identificarse (por ejemplo, sin acceso al correo registrado).
 */
export function Pie() {
  return (
    <footer className="border-t border-neutral-200 bg-white">
      <div className="mx-auto flex max-w-3xl flex-col gap-1 px-4 py-6 text-sm text-neutral-700">
        <h2 className="font-semibold text-neutral-900">¿Prefiere hablar con una persona?</h2>
        <p>Comercial de Comercializadora Interoffice S.A.S., por teléfono, WhatsApp o correo:</p>
        <ul className="flex flex-wrap gap-x-5">
          {TELEFONOS_COMERCIAL.map((telefono) => (
            <li key={telefono}>
              <a href={enlaceTelefono(telefono)} className={ENLACE}>
                {telefono}
              </a>
            </li>
          ))}
          <li>
            <a href={`mailto:${CORREO_COMERCIAL}`} className={ENLACE}>
              {CORREO_COMERCIAL}
            </a>
          </li>
        </ul>
      </div>
    </footer>
  );
}
