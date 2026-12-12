import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = { title: 'Gasto de la IA · Admin Interoffice' };

export default function LayoutGasto({ children }: { children: ReactNode }) {
  return children;
}
