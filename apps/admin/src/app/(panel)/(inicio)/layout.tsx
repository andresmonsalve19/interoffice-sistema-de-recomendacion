import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/** Solo da el título: la página es de cliente y no puede exportar `metadata`. */
export const metadata: Metadata = { title: 'Inicio · Admin Interoffice' };

export default function LayoutInicio({ children }: { children: ReactNode }) {
  return children;
}
