import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = { title: 'Conversaciones · Admin Interoffice' };

export default function LayoutConversaciones({ children }: { children: ReactNode }) {
  return children;
}
