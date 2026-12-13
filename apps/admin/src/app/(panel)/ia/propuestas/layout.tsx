import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = { title: 'Propuestas del optimizador · Admin Interoffice' };

export default function LayoutPropuestas({ children }: { children: ReactNode }) {
  return children;
}
