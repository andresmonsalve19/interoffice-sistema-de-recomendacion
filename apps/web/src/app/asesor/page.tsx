import type { Metadata } from 'next';
import { Encabezado } from '../../componentes/encabezado';
import { Asesor } from './asesor';

export const metadata: Metadata = { title: 'Asesor · Interoffice' };

export default function PaginaAsesor() {
  return (
    <>
      <Encabezado />
      <main id="contenido" className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-8">
        <Asesor />
      </main>
    </>
  );
}
