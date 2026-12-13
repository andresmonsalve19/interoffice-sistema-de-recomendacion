import { Encabezado } from '../componentes/encabezado';
import { claveSitioTurnstile } from '../lib/configuracion';
import { Acceso } from './acceso';

export default function Inicio() {
  return (
    <>
      <Encabezado />
      {/* tabIndex -1: el enlace «Saltar al contenido» deja el foco aquí. */}
      <main
        id="contenido"
        tabIndex={-1}
        className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-6 px-4 py-8 focus:outline-none sm:py-12"
      >
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold text-balance sm:text-3xl">
            Le ayudamos a elegir sus sillas y repuestos
          </h1>
          <p className="text-neutral-700">
            Cuéntele al asesor qué necesita y le recomendará productos del catálogo de
            Comercializadora Interoffice, con el precio que le corresponde, más IVA del 19 %.
          </p>
        </div>
        <Acceso claveSitio={claveSitioTurnstile()} />
      </main>
    </>
  );
}
