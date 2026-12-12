import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = { title: 'Inteligencia artificial · Admin Interoffice' };

export default function LayoutIa({ children }: { children: ReactNode }) {
  return children;
}
