import type { Metadata } from 'next';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Admin · Interoffice',
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Cada página se genera en la solicitud: la CSP lleva un nonce nuevo cada vez (src/proxy.ts).
  await connection();
  return (
    <html lang="es-CO">
      <body className="min-h-dvh bg-neutral-100 text-neutral-900 antialiased">{children}</body>
    </html>
  );
}
