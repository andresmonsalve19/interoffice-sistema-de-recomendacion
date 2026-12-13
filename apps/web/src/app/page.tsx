import { Encabezado } from '../componentes/encabezado';
import { claveSitioTurnstile } from '../lib/configuracion';
import { Acceso } from './acceso';

export default function Inicio() {
  return (
    <>
      <Encabezado />
      <main id="contenido" className="mx-auto flex max-w-lg flex-col gap-6 px-4 py-8 sm:py-12">
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold text-balance sm:text-3xl">
            Le ayudamos a elegir sus sillas y repuestos
          </h1>
          <p className="text-neutral-700">
            Cuéntele al asesor qué necesita y le recomendará productos del catálogo de
            Comercializadora Interoffice, con el precio de su lista más IVA.
          </p>
        </div>
        <Acceso claveSitio={claveSitioTurnstile()} />
      </main>
    </>
  );
}
