import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = { title: 'Cotizaciones · Admin Interoffice' };

export default function LayoutCotizaciones({ children }: { children: ReactNode }) {
  return children;
}
