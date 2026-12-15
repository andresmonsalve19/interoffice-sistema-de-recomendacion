import type { Metadata } from 'next';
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
    <main
      id="contenido"
      className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-6 p-4 sm:p-6"
    >
      <header className="flex flex-col gap-1 text-center">
        <p className="text-sm font-medium tracking-wide text-neutral-700 uppercase">Interoffice</p>
        <h1 className="text-2xl font-semibold text-neutral-900">Panel administrativo</h1>
      </header>
      <FormularioIngreso claveSitio={claveSitioTurnstile()} motivo={conocido} />
    </main>
  );
}
