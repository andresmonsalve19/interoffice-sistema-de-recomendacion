import type { Metadata } from 'next';
import { Encabezado } from '../../componentes/encabezado';
import { Asesor } from './asesor';

export const metadata: Metadata = { title: 'Asesor · Interoffice' };

export default function PaginaAsesor() {
  return (
    <>
      <Encabezado />
      <main
        id="contenido"
        tabIndex={-1}
        className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 pt-6 focus:outline-none"
      >
        <Asesor />
      </main>
    </>
  );
}
