import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = { title: 'Productos · Admin Interoffice' };

export default function LayoutProductos({ children }: { children: ReactNode }) {
  return children;
}
