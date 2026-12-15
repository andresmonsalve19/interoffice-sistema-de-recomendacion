import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = { title: 'Nuevo caso · Admin Interoffice' };

export default function LayoutCasoNuevo({ children }: { children: ReactNode }) {
  return children;
}
