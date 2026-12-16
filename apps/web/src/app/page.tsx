import Image from 'next/image';
import { claveSitioTurnstile } from '../lib/configuracion';
import { Acceso } from './acceso';

/** Tres sillas del catálogo sobre el piso arena del diseño «Luz del Caribe» (decorativas). */
const SILLAS = [
  {
    src: '/entrada/milo-gr.webp',
    ancho: 282,
    alto: 417,
    clase: 'h-[104px] sm:h-52 lg:h-[250px]',
  },
  {
    src: '/entrada/milo-pr.webp',
    ancho: 290,
    alto: 477,
    clase: 'h-[124px] sm:h-60 lg:h-[290px]',
  },
  {
    src: '/entrada/bruna-br006pp.webp',
    ancho: 255,
    alto: 418,
    clase: 'h-[100px] sm:h-48 lg:h-[240px]',
  },
] as const;

/**
 * La entrada (diseño aprobado «Luz del Caribe», Main y AccesoCel): a la izquierda el logo, el
 * título y las sillas sobre el piso; a la derecha, sobre arena, el formulario de identificación.
 */
export default function Inicio() {
  return (
    // tabIndex -1: el enlace «Saltar al contenido» deja el foco aquí.
    <main
      id="contenido"
      tabIndex={-1}
      className="flex w-full flex-1 flex-col focus:outline-none lg:min-h-dvh lg:flex-row"
    >
      <section className="flex min-w-0 flex-col bg-white px-5 pt-[18px] sm:px-8 sm:pt-8 lg:basis-3/5 lg:shrink-0 xl:basis-2/3 lg:grow-0 lg:px-16 lg:pt-12">
        <Image
          src="/marca/logo-interoffice.webp"
          alt="Interoffice"
          width={386}
          height={112}
          priority
          unoptimized
          className="h-[46px] w-auto self-start lg:h-14"
        />
        <h1 className="mt-4 max-w-[720px] text-[1.625rem] leading-[1.15] font-bold text-balance text-indigo sm:mt-10 sm:text-4xl lg:mt-16 lg:text-[2.75rem]">
          Para su negocio o para su oficina, le ayudamos a encontrar lo que necesita.
        </h1>
        <p className="mt-3 max-w-[600px] text-base text-pretty text-suave sm:mt-4 sm:text-lg lg:text-[1.1875rem]">
          Offi, nuestro asesor virtual, conoce el catálogo de Interoffice: sillas, partes, repuestos
          y kits para tapizar. Le recomienda, le muestra sus precios y le envía la cotización a su
          correo.
        </p>
        {/* El piso: blanco arriba y arena abajo, con la sombra de cada silla. */}
        <div
          aria-hidden="true"
          className="-mx-5 mt-4 flex min-h-[150px] items-end justify-center gap-[22px] overflow-hidden bg-[linear-gradient(180deg,#fff_0_58%,var(--color-arena)_58%)] px-6 pt-4 pb-4 sm:-mx-8 sm:mt-8 sm:min-h-[260px] sm:gap-10 sm:pb-6 lg:-mx-16 lg:mt-auto lg:min-h-[360px] lg:gap-14 lg:pt-8 lg:pb-9"
        >
          {SILLAS.map((s) => (
            <span
              key={s.src}
              className="relative after:absolute after:-bottom-1 after:left-[38%] after:h-[18px] after:w-[78%] after:-skew-x-[40deg] after:rounded-[50%] after:bg-[rgb(0_53_122/0.17)] max-sm:after:h-3"
            >
              <Image
                src={s.src}
                alt=""
                width={s.ancho}
                height={s.alto}
                unoptimized
                className={`relative z-[1] w-auto ${s.clase}`}
              />
            </span>
          ))}
        </div>
      </section>
      <section
        aria-label="Identificación"
        className="flex flex-1 items-start justify-center bg-sol px-5 py-6 sm:px-8 sm:py-10 lg:basis-2/5 lg:items-start xl:basis-1/3 lg:pt-[12vh] lg:border-l lg:border-filete lg:px-10 lg:py-10 xl:px-14"
      >
        <div className="w-full max-w-[440px] lg:max-w-[520px]">
          <Acceso claveSitio={claveSitioTurnstile()} />
        </div>
      </section>
    </main>
  );
}
