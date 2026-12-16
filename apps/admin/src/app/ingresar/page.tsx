import type { Metadata } from 'next';
import Image from 'next/image';
import { claveSitioTurnstile } from '../../lib/configuracion';
import type { MotivoSalida } from '../../lib/sesion';
import { FormularioIngreso } from './formulario-ingreso';

export const metadata: Metadata = { title: 'Ingresar · Admin Interoffice' };

const MOTIVOS: readonly MotivoSalida[] = ['vencida', 'cerrada', 'todas'];

export default async function PaginaIngreso({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { motivo } = await searchParams;
  const conocido = MOTIVOS.find((m) => m === motivo) ?? null;
  return (
    <div className="flex min-h-dvh flex-wrap bg-sol">
      {/* Diseño PanelIngreso: la marca en índigo a la izquierda y el formulario en una tarjeta. */}
      <section className="flex flex-[1_1_420px] flex-col bg-indigo px-6 py-8 text-white sm:p-12 lg:max-w-[560px]">
        <span className="self-start rounded-xl bg-white px-3 py-2">
          <Image
            src="/marca/logo-interoffice.webp"
            alt="Comercializadora Interoffice S.A.S."
            width={165}
            height={48}
            priority
            unoptimized
            className="h-12 w-auto"
          />
        </span>
        <h1 className="mt-10 font-titulo text-[28px] leading-[1.2] font-bold text-white sm:mt-auto sm:text-[34px]">
          Panel de administración
        </h1>
        <p className="mt-2.5 max-w-[380px] text-lila-texto">
          Catálogo, precios, clientes, inteligencia artificial y gasto del asesor.
        </p>
        <p className="mt-7 border-t border-white/20 pt-4 text-sm text-lila-texto">
          Acceso protegido: contraseña, código de su aplicación de autenticación y verificación de
          Cloudflare.
        </p>
      </section>
      <main
        id="contenido"
        className="flex flex-[999_1_520px] items-center justify-center px-4 py-10 sm:px-6"
      >
        <FormularioIngreso claveSitio={claveSitioTurnstile()} motivo={conocido} />
      </main>
    </div>
  );
}
