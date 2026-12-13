import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = { title: 'Memoria de casos · Admin Interoffice' };

export default function LayoutCasos({ children }: { children: ReactNode }) {
  return children;
}
