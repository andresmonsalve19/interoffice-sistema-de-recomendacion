import { CORREO_COMERCIAL, enlaceTelefono, TELEFONOS_COMERCIAL } from '@interoffice/shared';

const ENLACE =
  'inline-flex min-h-11 items-center rounded-sm font-semibold text-marino underline underline-offset-2 hover:text-indigo focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-accion-osc';

/**
 * Pie común: el contacto de comercial (context/01), para quien prefiera hablar con una persona
 * o no pueda identificarse (por ejemplo, sin acceso al correo registrado).
 */
export function Pie() {
  return (
    <footer className="border-t border-filete bg-arena-clara">
      <div className="mx-auto flex max-w-4xl flex-col gap-1 px-4 py-6 text-sm text-suave sm:px-6">
        <h2 className="text-base font-semibold text-indigo">¿Prefiere hablar con una persona?</h2>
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
