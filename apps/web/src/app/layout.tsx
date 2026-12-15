import type { Metadata, Viewport } from 'next';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { Pie } from '../componentes/pie';
import './globals.css';

export const metadata: Metadata = {
  title: 'Asesor Interoffice',
  description:
    'Asesoría con IA para elegir sillas de oficina y repuestos de Comercializadora Interoffice.',
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#ffffff' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Cada página se genera en la solicitud: la CSP lleva un nonce nuevo cada vez (src/proxy.ts).
  await connection();
  return (
    <html lang="es-CO">
      <body className="flex min-h-dvh flex-col bg-neutral-50 text-neutral-900 antialiased">
        <a
          href="#contenido"
          className="sr-only inline-flex min-h-11 items-center rounded-md bg-white px-4 py-2 font-medium text-sky-900 focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:outline-2 focus:outline-sky-700"
        >
          Saltar al contenido
        </a>
        {children}
        <Pie />
      </body>
    </html>
  );
}
