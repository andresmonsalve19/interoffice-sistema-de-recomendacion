import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = { title: 'Listas de precios · Admin Interoffice' };

export default function LayoutListas({ children }: { children: ReactNode }) {
  return children;
}
