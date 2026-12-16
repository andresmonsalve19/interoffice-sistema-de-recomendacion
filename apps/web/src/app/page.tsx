import Image from 'next/image';
import { Encabezado } from '../componentes/encabezado';
import { claveSitioTurnstile } from '../lib/configuracion';
import { Acceso } from './acceso';

/** Tres sillas del catálogo sobre el piso arena del diseño «Luz del Caribe» (decorativas). */
const SILLAS = [
  { src: '/entrada/milo-gr.webp', ancho: 282, alto: 417, clase: 'h-32 sm:h-56 lg:h-60' },
  { src: '/entrada/milo-pr.webp', ancho: 290, alto: 477, clase: 'h-40 sm:h-64 lg:h-72' },
  { src: '/entrada/bruna-br006pp.webp', ancho: 255, alto: 418, clase: 'h-28 sm:h-52 lg:h-56' },
] as const;

export default function Inicio() {
  return (
    <>
      <Encabezado ancho="max-w-none lg:px-16" />
      {/* tabIndex -1: el enlace «Saltar al contenido» deja el foco aquí. */}
      <main
        id="contenido"
        tabIndex={-1}
        className="flex w-full flex-1 flex-col focus:outline-none lg:flex-row"
      >
        <section className="flex min-w-0 flex-col bg-white lg:flex-[1.4]">
          <div className="flex w-full max-w-3xl flex-col gap-4 px-4 pt-8 sm:px-6 sm:pt-12 lg:px-16 lg:pt-16">
            <h1 className="text-3xl leading-tight font-bold text-indigo sm:text-4xl lg:text-[2.75rem]">
              Le ayudamos a escoger la silla correcta, con sus precios.
            </h1>
            <p className="max-w-xl text-lg text-pretty text-suave">
              Cuéntele a Offi, su asesor, qué necesita: sillas de oficina, de espera o repuestos. Le
              recomienda del catálogo y le envía la cotización a su correo.
            </p>
          </div>
          {/* El piso: blanco arriba y arena abajo, con la sombra de cada silla. */}
          <div
            aria-hidden="true"
            className="mt-8 flex flex-1 items-end justify-center gap-3 overflow-hidden bg-[linear-gradient(180deg,#fff_0_58%,var(--color-arena)_58%)] px-4 pt-6 pb-8 sm:gap-12 lg:mt-auto lg:min-h-[22rem] lg:pb-10"
          >
            {SILLAS.map((s) => (
              <span
                key={s.src}
                className="relative after:absolute after:bottom-1 after:left-[44%] after:h-3 after:w-1/2 after:-skew-x-[40deg] after:rounded-[50%] after:bg-marino/15"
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
          className="flex items-start justify-center border-filete px-4 py-8 sm:px-6 lg:flex-1 lg:items-center lg:border-l lg:py-12"
        >
          <div className="w-full max-w-md">
            <Acceso claveSitio={claveSitioTurnstile()} />
          </div>
        </section>
      </main>
    </>
  );
}
