import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = { title: 'Auditoría · Admin Interoffice' };

export default function LayoutAuditoria({ children }: { children: ReactNode }) {
  return children;
}
