import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { Pie } from '../componentes/pie';
import './globals.css';

// Las fuentes se sirven desde la propia web (fuentes/LEEME.md): ninguna solicitud sale a Google.
const texto = localFont({
  src: './fuentes/figtree-latin.woff2',
  weight: '400 700',
  display: 'swap',
  variable: '--fuente-texto',
});
const titulo = localFont({
  src: [
    { path: './fuentes/poppins-600-latin.woff2', weight: '600' },
    { path: './fuentes/poppins-700-latin.woff2', weight: '700' },
  ],
  display: 'swap',
  variable: '--fuente-titulo',
});

export const metadata: Metadata = {
  title: 'Offi · Asesor Interoffice',
  description:
    'Offi, el asesor con IA de Comercializadora Interoffice, le ayuda a elegir sillas de oficina y repuestos.',
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#2d318c' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Cada página se genera en la solicitud: la CSP lleva un nonce nuevo cada vez (src/proxy.ts).
  await connection();
  return (
    <html lang="es-CO" className={`${texto.variable} ${titulo.variable}`}>
      <body className="flex min-h-dvh flex-col bg-sol font-sans text-tinta antialiased">
        <a
          href="#contenido"
          className="sr-only inline-flex min-h-11 items-center rounded-boton bg-white px-4 py-2 font-semibold text-indigo shadow-boton focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:outline-3 focus:outline-accion-osc"
        >
          Saltar al contenido
        </a>
        {children}
        <Pie />
      </body>
    </html>
  );
}
