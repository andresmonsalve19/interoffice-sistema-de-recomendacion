import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = { title: 'Clientes · Admin Interoffice' };

export default function LayoutClientes({ children }: { children: ReactNode }) {
  return children;
}
