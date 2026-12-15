import type { Metadata } from 'next';
import { Encabezado } from '../../componentes/encabezado';
import { Asesor } from './asesor';

// Mismo formato que los pasos del inicio: «qué es · Asesor Interoffice» (WCAG 2.4.2).
export const metadata: Metadata = { title: 'Offi, su asesor · Asesor Interoffice' };

export default function PaginaAsesor() {
  return (
    <>
      <Encabezado ancho="max-w-4xl" />
      <main
        id="contenido"
        tabIndex={-1}
        className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-4 pt-6 sm:px-6 focus:outline-none"
      >
        <Asesor />
      </main>
    </>
  );
}
